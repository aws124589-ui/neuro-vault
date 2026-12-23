/**
 * 「🧩 整理成節點」（對話搬家第 2 批）：用 AI 把分頁裡的對話整理成總覽、概念與路徑，直接加進目前的分頁。
 * 入口：對話搬家視窗的「同時整理成節點」，以及對話紀錄每段對話的按鈕。
 * 一段對話整理完就寫進圖（一段一個復原點）；中途停止時，已經整理好的留著。
 * 開了併發時，好幾段對話（以及一段對話裡的好幾段文字）同時請 AI 整理，總請求數不超過設定的數量；寫進圖的部分一段接一段。
 */
import { notReadyText } from "./ai-ready";
import { activeConfig, aiReady, cancel, chatJson } from "../ai/client";
import { parallelLimit } from "../ai/config";
import { gate, pool, serial } from "../core/pool";
import * as api from "../data/api";
import type { Source } from "../data/types";
import { buildChatGraph, chatMaxNodes, chatUnits, type NewContent } from "../doc/chat-graph";
import { UserError } from "../doc/errors";
import { analyze } from "../doc/pipeline";
import { settings } from "../state/settings";
import { aiCtx, fatal } from "./doc-import";
import { ask } from "./dialog";
import { $ } from "./dom";
import { toast } from "./toast";
import { t as tr } from "../i18n";

export interface OrganizeHooks {
  tabId(): string;
  addContent(c: NewContent, what: string): Promise<void>;
  freeCenter(r: number): { x: number; y: number };
  chatOrganized(chatId: string): { source: Source | null; overviews: string[]; chatNode: string | null };
  /** 整理完：選取最後一段對話的總覽節點並亮出路徑 */
  done(overviewId: string): void;
}

let hooks: OrganizeHooks;
let busy = false;
let aborted = false;
/** 還在跑的 AI 請求（併發時同時有好幾個；停止時全部取消） */
const running = new Set<string>();

export const organizing = () => busy;

/** 整理一段對話平均幾秒（這次程式開著期間量到的，併發時是平均攤到每段的時間；還沒量過時用 15 秒估） */
let measured = { secs: 0, chats: 0 };
export const secPerChat = () => (measured.chats ? measured.secs / measured.chats : 15);

function step(text: string, pct?: number) {
  $("orgStep").textContent = text;
  if (pct != null) $("orgBar").style.width = `${Math.round(pct * 100)}%`;
}

function log(text: string, warn = false) {
  const l = $("orgLog");
  const d = document.createElement("div");
  if (warn) d.className = "warn";
  d.textContent = text;
  l.appendChild(d);
  l.scrollTop = l.scrollHeight;
}

function stop() {
  if (!busy) return;
  aborted = true;
  for (const id of running) void cancel(id);
  step(tr("org.stopping"));
}

/**
 * 整理目前分頁的這幾段對話。ask：已經整理過的對話先問要不要再整理一次（從對話紀錄按的時候）。
 * chatNodes：還沒有對話節點的對話，在總覽下方一起建一個（對話搬家勾了「建立對話節點」時）；已經有的一律讓總覽連過去。
 */
export async function organizeChats(ids: string[], opt: { ask?: boolean; chatNodes?: boolean } = {}): Promise<void> {
  if (busy) return toast(tr("org.busy"));
  if (!ids.length) return;
  if (!aiReady()) return toast(notReadyText());
  if (opt.ask && ids.length === 1) {
    const done = hooks.chatOrganized(ids[0]).overviews;
    if (done.length && !(await ask({ title: tr("org.again.title"), msg: tr("org.again.msg", { list: done.join(tr("common.listSep")) }), ok: tr("org.again.ok") }))) return;
  }
  busy = true;
  aborted = false;
  $("orgTitle").textContent = tr("org.title");
  $("orgBody").innerHTML = '<div class="imp-prog"><i id="orgBar"></i></div><div id="orgStep" class="imp-step"></div><div id="orgLog" class="imp-log"></div>';
  $("orgCancel").textContent = tr("doc.cancel.run");
  $("orgDlg").classList.add("show");
  const t0 = Date.now();
  const tabId = hooks.tabId();
  const model = activeConfig().model;
  let made = 0;
  let concepts = 0;
  let last: string | null = null;
  try {
    const titles = new Map((await api.chats.list(tabId)).map((c) => [c.id, c.title]));
    const limit = parallelLimit(settings.get().ai);
    // 所有 AI 請求共用一個閘門：好幾段對話同時整理、每段裡面又分好幾段，總數也不超過設定
    const slot = gate(limit);
    // 一次一段時，還剩幾段的預估時間
    const eta = (i: number) => (i > 0 && ids.length - i > 1 ? tr("org.eta", { m: Math.max(1, Math.round(((ids.length - i) * secPerChat()) / 60)) }) : "");
    const write = serial();
    let doneN = 0;
    let fatalErr: unknown = null;
    step(tr("org.progress", { done: 0, n: ids.length }), 0);
    await pool(
      ids,
      limit,
      async (id, i) => {
        const title = titles.get(id) || tr("chat.hist.untitled");
        const head = tr("org.chat", { i: i + 1, n: ids.length, name: title });
        const tag = (text: string) => (limit > 1 ? `[${title}] ${text}` : text);
        try {
          const msgs = await api.chats.messages(id);
          log(head);
          if (!msgs.some((m) => m.content.trim())) return log(tag(tr("org.empty")), true);
          const a = await analyze(
            { kind: "text", units: chatUnits(msgs), pageCount: null, mime: "text/plain", scanned: false },
            {
              fileName: title,
              chat: true,
              maxNodes: chatMaxNodes(msgs, settings.get().ai.maxNodes),
              ctx: aiCtx(),
              // 一次一段時照原本顯示每段的步驟；併發時只顯示完成幾段（各段的步驟交錯會看不懂）
              step: (text, p) => limit === 1 && step(`${head}${eta(i)}　${text}`, (i + p) / ids.length),
              log: (text, warn) => log(tag(text), warn),
              aborted: () => aborted || !!fatalErr,
              parallel: limit,
              ask: (messages) =>
                slot(async () => {
                  const rid = crypto.randomUUID();
                  running.add(rid);
                  try {
                    return await chatJson(messages, { requestId: rid, feature: "doc", usage: "organize" });
                  } catch (e) {
                    const msg = (e as Error).message;
                    throw fatal(msg) ? new UserError(msg, tr("doc.fatal.tip")) : e;
                  } finally {
                    running.delete(rid);
                  }
                }),
            },
          );
          if (aborted) return;
          // 寫進圖：一段接一段（找空位、復原點才不會互相打架）
          await write(async () => {
            const R = Math.max(220, a.concepts.length * 26);
            const had = hooks.chatOrganized(id);
            const g = buildChatGraph(a, {
              tabId,
              chat: { id, title },
              source: had.source ?? undefined,
              chatNode: had.chatNode ?? (opt.chatNodes ? "new" : null),
              model,
              now: Date.now(),
              newId: () => crypto.randomUUID(),
              center: hooks.freeCenter(R),
            });
            await hooks.addContent(g.content, tr("hist.organize", { name: title }));
            made++;
            concepts += a.concepts.length;
            last = g.overviewId;
            log(tag(tr("org.chatDone", { c: a.concepts.length, l: g.content.relations.length })));
          });
        } catch (e) {
          // AI 服務本身的問題、或使用者停止：整批停下；其他錯誤只略過這一段
          if (aborted) return;
          if (e instanceof UserError) fatalErr = e;
          else log(tag(tr("org.chatFail", { err: (e as Error).message })), true);
        } finally {
          doneN++;
          if (limit > 1) step(tr("org.progress", { done: doneN, n: ids.length }), doneN / ids.length);
        }
      },
      () => aborted || !!fatalErr,
    );
    if (fatalErr) throw fatalErr;
    if (made) measured = { secs: measured.secs + (Date.now() - t0) / 1000, chats: measured.chats + made };
  } catch (e) {
    if (!aborted) {
      const err = e as UserError;
      log(`✘ ${err.message}` + (err.tip ? `　${err.tip}` : ""), true);
      $("orgCancel").textContent = tr("common.close");
      busy = false;
      return;
    }
  } finally {
    busy = false;
  }
  $("orgDlg").classList.remove("show");
  const s = Math.round((Date.now() - t0) / 1000);
  toast(aborted ? tr("org.stopped", { n: made, c: concepts }) : tr("org.done", { n: made, c: concepts, s }));
  if (last) hooks.done(last);
}

export function initChatOrganize(h: OrganizeHooks): void {
  hooks = h;
  $("orgCancel").addEventListener("click", () => {
    if (busy) stop();
    else $("orgDlg").classList.remove("show");
  });
  $("orgDlg").addEventListener("keydown", (e) => e.stopPropagation());
}

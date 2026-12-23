/**
 * 書僮：筆記模式右上方，針對目前這則筆記的多輪問答。
 * - 對話保存在節點底下（data-format §2.8 的 node_id）；「設定 → 對話紀錄 → 保存對話紀錄」關閉時只留在記憶體
 * - 書頁上反白一段文字按「問書僮」，那段會附在問題前面（訊息的 quote）
 * - 只問答解惑，不產生節點或連結；回答可以用 Markdown
 * - 換到別的筆記時，還在回答的會繼續寫完、存到原本那則筆記的對話
 */
import { activeConfig, aiOff, aiReady, cancel, chatStream, isAborted } from "../ai/client";
import { stripThink } from "../ai/exclude-rules";
import { type KbPassage, kbCited, kbInline, kbPromptBlock } from "../ai/kb-context";
import { type TutorTurn, buildTutorPrompt } from "../ai/tutor";
import type { BodyRef, RefSource } from "../ai/body";
import * as api from "../data/api";
import { isSealedNode } from "../data/types";
import { clip, filesBudget } from "../doc/file-text";
import { settings } from "../state/settings";
import { notReadyHtml, onAiReadyChange } from "./ai-ready";
import { ask } from "./dialog";
import { $ } from "./dom";
import { bindKbScope, kbFor, kbScopeHtml, kbSourceClick, kbSourcesHtml } from "./kb-cite";
import { mdHtml, withCaret } from "./markdown";
import { toast } from "./toast";
import { onLangChange, t } from "../i18n";

export interface TutorHooks {
  tabId(): string;
  /** 節點的標題、內文與參考筆記（激活的節點；沒有時用相連的節點） */
  context(nodeId: string): { title: string; body: string; refs: BodyRef[]; source: RefSource; type: string } | null;
  /** 文件、對話節點的文字（內文就是檔案或對話） */
  fileText(nodeId: string): Promise<string | null>;
}

interface Turn extends TutorTurn {
  /** 這次回答查到的個人知識庫段落與引用到的（只在畫面上，不保存） */
  passages?: KbPassage[];
  cited?: KbPassage[];
  error?: boolean;
}

interface NodeTalk {
  chatId: string | null;
  turns: Turn[];
  loaded: boolean;
}

let hooks: TutorHooks;
let cur: string | null = null;
const talks = new Map<string, NodeTalk>();
/** 還在回答中的那一則 */
let live: { nodeId: string; text: string; reqId: string } | null = null;
/** 反白後按「問書僮」帶進來、還沒送出的段落 */
let pending: string | null = null;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const talkOf = (id: string) => {
  let x = talks.get(id);
  if (!x) talks.set(id, (x = { chatId: null, turns: [], loaded: false }));
  return x;
};

/** 換到另一則筆記（筆記模式每次換頁都會呼叫）；null 表示離開筆記模式 */
export function showTutor(nodeId: string | null): void {
  // 同一則筆記重畫書頁時不動（不然捲動位置、打到一半的字會跑掉）
  if (nodeId === cur && $("nmTutor").childElementCount) return;
  pending = null;
  cur = nodeId;
  if (!nodeId) return void ($("nmTutor").innerHTML = "");
  const talk = talkOf(nodeId);
  if (!talk.loaded) void load(nodeId);
  render();
}

/** 切換分頁、鎖定時：清掉記在記憶體裡的對話（之後從資料庫重新讀） */
export function resetTutor(): void {
  for (const [id] of talks) if (live?.nodeId !== id) talks.delete(id);
  pending = null;
  cur = null;
}

async function load(nodeId: string): Promise<void> {
  const talk = talkOf(nodeId);
  talk.loaded = true;
  try {
    const ch = await api.chats.ofNode(hooks.tabId(), nodeId);
    if (!ch) return;
    const msgs = await api.chats.messages(ch.id);
    talk.chatId = ch.id;
    // 讀進來之前已經問了的（很少見）接在後面
    talk.turns = [...msgs.map((m) => ({ role: m.role, content: m.content, quote: m.quote ?? null })), ...talk.turns];
    if (cur === nodeId) render();
  } catch (e) {
    toast((e as Error).message);
  }
}

/** 反白後按「問書僮」：把那段放進輸入框上方，等使用者打問題（直接按送出就是請它解釋那段） */
export function askTutor(quote: string): void {
  if (!cur) return;
  pending = quote.trim().slice(0, 2000);
  render();
  const inp = document.getElementById("tuInput") as HTMLTextAreaElement | null;
  inp?.focus();
}

export const tutorBusy = () => !!live;

// ---- 畫面 ----

function turnHtml(x: Turn): string {
  if (x.role === "user") {
    return (
      `<div class="tu-msg tu-user">` +
      (x.quote ? `<div class="tu-quote">${esc(x.quote)}</div>` : "") +
      (x.content.trim() ? `<div>${esc(x.content)}</div>` : `<div class="tu-dim">${t("tutor.explainShort")}</div>`) +
      `</div>`
    );
  }
  if (x.error) return `<div class="tu-msg tu-err">✘ ${esc(x.content)}</div>`;
  return `<div class="tu-msg tu-ai"><div class="md">${mdHtml(x.content)}</div>${x.passages ? kbSourcesHtml(x.cited ?? [], x.passages) : ""}</div>`;
}

/** toEnd：整個重畫時直接捲到最後 */
function renderLog(toEnd = false): void {
  const log = document.getElementById("tuLog");
  if (!log || !cur) return;
  const talk = talkOf(cur);
  const atEnd = toEnd || log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  let h = talk.turns.map(turnHtml).join("");
  if (live?.nodeId === cur) {
    const text = stripThink(live.text);
    h += `<div class="tu-msg tu-ai"><div class="md">${text ? withCaret(mdHtml(text), '<span class="qa-caret">▍</span>') : `<span class="tu-dim">${t("tutor.thinking")}</span>`}</div></div>`;
  }
  log.innerHTML = h || `<div class="tu-intro">${t("tutor.intro")}<div class="nm-tips">${t("note.tips")}</div></div>`;
  if (atEnd || live?.nodeId === cur) log.scrollTop = log.scrollHeight;
}

function render(): void {
  const box = $("nmTutor");
  if (!cur) return void (box.innerHTML = "");
  // 關閉 AI：書僮暫停，只留操作說明（對話紀錄還在，打開 AI 就回來）
  if (aiOff()) return void (box.innerHTML = `<div class="tu-log"><div class="tu-intro">${t("tutor.off")}<div class="nm-tips">${t("note.tips")}</div></div></div>`);
  const talk = talkOf(cur);
  const busy = live?.nodeId === cur;
  // 重畫時留住打到一半的問題與焦點
  const old = document.getElementById("tuInput") as HTMLTextAreaElement | null;
  const typed = old?.value ?? "";
  const focused = !!old && document.activeElement === old;
  box.innerHTML =
    `<div class="tu-head"><span>💬 ${t("tutor.title")}</span><span class="sp"></span>` +
    (talk.turns.length ? `<button type="button" class="tu-clear" data-tu="clear"${busy ? " disabled" : ""}>${t("tutor.clear")}</button>` : "") +
    `</div><div id="tuLog" class="tu-log"></div>` +
    (aiReady()
      ? (pending ? `<div class="tu-pending"><div class="tu-quote">${esc(pending)}</div><button type="button" class="xbtn" data-tu="unquote" title="${t("tutor.unquote")}">✕</button></div>` : "") +
        `<div id="tuKb" class="tu-kb">${kbScopeHtml("tutor")}</div>` +
        `<div class="tu-ask"><textarea id="tuInput" rows="2" placeholder="${t(pending ? "tutor.ph.quote" : "tutor.ph")}"></textarea>` +
        `<button type="button" data-tu="send" class="${busy ? "stop" : ""}">${t(busy ? "ai.stop" : "common.ask")}</button></div>`
      : `<div class="tu-nr">${notReadyHtml()}</div>`);
  const inp = document.getElementById("tuInput") as HTMLTextAreaElement | null;
  if (inp) {
    inp.value = typed;
    if (focused) inp.focus();
  }
  renderLog(true);
}

// ---- 問答 ----

async function send(): Promise<void> {
  const id = cur;
  if (!id) return;
  if (live) {
    if (live.nodeId === id) void cancel(live.reqId);
    else toast(t("tutor.busyOther"));
    return;
  }
  const inp = document.getElementById("tuInput") as HTMLTextAreaElement | null;
  const q = inp?.value.trim() ?? "";
  const quote = pending;
  if (!q && !quote) return inp?.focus();
  const cx = hooks.context(id);
  if (!cx) return;
  let body = cx.body;
  if (isSealedNode(cx)) {
    // 文件、對話節點：讀檔案或對話的文字當內文（太長時只取上下文放得下的部分）
    const text = await hooks.fileText(id);
    if (!text?.trim()) return toast(t("ai.ask.noFile"));
    body = clip(text, filesBudget(activeConfig().ctx));
  }
  const talk = talkOf(id);
  // 沒有得到回答的問題（失敗、停止時什麼都沒收到）和錯誤訊息不給模型看，不然會變成連續兩則使用者訊息
  const answered = (i: number) => talk.turns[i + 1]?.role === "assistant" && !talk.turns[i + 1].error;
  const history = talk.turns.filter((x, i) => !x.error && (x.role === "assistant" || answered(i)));
  talk.turns.push({ role: "user", content: q, quote });
  if (inp) inp.value = "";
  pending = null;
  const reqId = crypto.randomUUID();
  live = { nodeId: id, text: "", reqId };
  render();
  const save = settings.get().saveChats;
  try {
    if (save) {
      talk.chatId ??= (await api.chats.forNode(hooks.tabId(), id, cx.title || t("common.untitled"))).id;
      await api.chats.append(talk.chatId, "user", q, null, [], quote);
    }
  } catch (e) {
    toast((e as Error).message);
  }
  const passages = await kbFor("tutor", `${quote ?? ""} ${q}`);
  const messages = buildTutorPrompt({ ...cx, body, history, question: q, quote, kb: kbPromptBlock(passages), ctx: activeConfig().ctx });
  let out = "";
  let failed: string | null = null;
  try {
    out = await chatStream(
      messages,
      (piece) => {
        if (!live) return;
        live.text += piece;
        if (cur === id) renderLog();
      },
      { requestId: reqId, feature: "tutor" },
    );
  } catch (e) {
    // 中途停止：留下已經收到的部分
    if (isAborted(e)) out = live?.text ?? "";
    else failed = (e as Error).message;
  }
  live = null;
  const text = stripThink(out);
  if (failed) talk.turns.push({ role: "assistant", content: failed, error: true });
  else if (text) {
    const content = kbInline(text, passages);
    talk.turns.push({ role: "assistant", content, passages, cited: kbCited(text, passages) });
    if (save && talk.chatId) await api.chats.append(talk.chatId, "assistant", content, activeConfig().model).catch((e: Error) => toast(e.message));
  }
  if (cur === id) render();
}

async function clear(): Promise<void> {
  const id = cur;
  if (!id || live?.nodeId === id) return;
  const talk = talkOf(id);
  if (!(await ask({ title: t("tutor.clear"), msg: t("tutor.clear.msg"), ok: t("tutor.clear.ok"), danger: true }))) return;
  try {
    if (talk.chatId) await api.chats.remove(talk.chatId);
    talks.set(id, { chatId: null, turns: [], loaded: true });
  } catch (e) {
    toast((e as Error).message);
  }
  if (cur === id) render();
}

export function initTutor(h: TutorHooks): void {
  hooks = h;
  const box = $("nmTutor");
  onLangChange(() => cur && render());
  onAiReadyChange(() => cur && render());
  let off = settings.get().aiOff;
  settings.subscribe((s) => {
    if (s.aiOff === off) return;
    off = s.aiOff;
    if (cur) render();
  });
  bindKbScope(box, "tutor", () => render());
  box.addEventListener("click", (e) => {
    const el = e.target as Element;
    if (kbSourceClick(el)) return;
    const act = el.closest<HTMLElement>("[data-tu]")?.dataset.tu;
    if (act === "send") void send();
    else if (act === "clear") void clear();
    else if (act === "unquote") {
      pending = null;
      render();
    }
  });
  box.addEventListener("keydown", (e) => {
    if ((e.target as HTMLElement).id !== "tuInput") return;
    // Enter 送出、Shift+Enter 換行（選字中不算）
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void send();
    }
  });
}

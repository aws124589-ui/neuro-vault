/**
 * AI 助手面板（工具列「⚙ 設定」右邊的按鈕）：問這個程式怎麼用。
 * 流程：用說明的搜尋找出相關的 Q&A → 連同介面狀態交給 AI（src/ai/assist.ts）→ 串流顯示回答；
 * 回答提到的功能變成按鈕、依據的 Q&A 變成連結（打開設定 → 說明的那一條）。
 * 還沒設定 AI 時，直接列出說明裡最相關的幾條。對話不保存，關掉程式就沒了。
 */
import {
  MAX_OPS,
  type AssistAction,
  type AssistBody,
  type AssistOp,
  type AssistState,
  type AssistTurn,
  buildMessages,
  parseReply,
  pickNamed,
  promisesOps,
  repairMessages,
  visibleText,
} from "../ai/assist";
import { OP_IDS, type OpHooks, type ResolvedOp, autoAllowed, opDef, resolveOp } from "./assist-ops";
import { aiOff, aiReady, cancel, chatStream, isAborted } from "../ai/client";
import { type HelpItem, type HelpRef, helpDoc, helpItems, searchHelp } from "../help";
import { mdHtml } from "./markdown";
import { kbCited, kbInline, kbPromptBlock } from "../ai/kb-context";
import { kbFor, kbSourceClick, kbSourcesHtml } from "./kb-cite";
import { onLangChange, t } from "../i18n";
import { ACTION_IDS, ASSIST_HIDDEN, DANGER_ACTIONS, SECTION_IDS } from "../app/registry-ids";
import { ask } from "./dialog";
import { toast } from "./toast";
import { $ } from "./dom";
import { onAiReadyChange } from "./ai-ready";
import { helpItemHtml, refButton, runRef } from "./help-settings";
import { quickAction } from "./quick-bar";
import { openSettings, sectionInfo } from "./settings-page";

export interface AssistHooks {
  /** 目前的介面狀態（不含任何筆記內容） */
  state(): AssistState;
  /** 打開前先讓位（例如關掉問答面板）；回傳 false 表示使用者取消 */
  beforeOpen(): Promise<boolean>;
  /** 代操作要用的編輯功能 */
  ops: OpHooks;
  /** 使用者在問題裡指名的節點內文（依編號；文件節點、鎖定的分頁不給） */
  bodies(labels: string[]): AssistBody[];
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** 每次交給 AI 幾條說明 */
const TOP_K = 6;

let hooks: AssistHooks;
let history: AssistTurn[] = [];
let running: string | null = null;

export const assistOpen = () => $("asBox").classList.contains("show");

export function closeAssist(): void {
  $("asBox").classList.remove("show");
  hooks.ops.peek?.(null);
}

export async function toggleAssist(): Promise<void> {
  if (assistOpen()) return closeAssist();
  if (!(await hooks.beforeOpen())) return;
  $("asBox").classList.add("show");
  if (!$("asOut").childElementCount) renderHint();
  $<HTMLTextAreaElement>("asInput").focus();
}

function renderHint() {
  const ex = [t("as.ex1"), t("as.ex2"), t("as.ex3")];
  $("asOut").innerHTML =
    `<div class="as-hint">${t("as.hint")}</div>` +
    (aiReady() ? "" : `<p class="as-note">${t(aiOff() ? "as.aiOff" : "as.noAi")}</p><div class="hp-acts">${refButton({ kind: "set", id: "ai" })}</div>`) +
    `<div class="as-ex">${ex.map((q) => `<button type="button" class="as-chip" data-ex="${esc(q)}">${esc(q)}</button>`).join("")}</div>`;
}

/** AI 的回答：Markdown（淨化過） */
const answerHtml = (text: string) => `<div class="md">${mdHtml(text)}</div>`;

/** 給 AI 的功能清單：所有功能與設定分類（名稱用目前的語言） */
function actionList(): AssistAction[] {
  const out: AssistAction[] = [];
  for (const id of ACTION_IDS) {
    if (ASSIST_HIDDEN.includes(id)) continue;
    const a = quickAction(id);
    if (a) out.push({ ref: `action:${id}`, label: t(a.label) });
  }
  for (const id of SECTION_IDS) {
    const s = sectionInfo(id);
    if (s) out.push({ ref: `set:${id}`, label: `${t("act.settings")} → ${t(s.label)}` });
  }
  return out;
}

/** 依據的 Q&A 連結 */
const citeLinks = (ids: string[]) => {
  const all = helpItems();
  const items = ids.map((id) => all.find((x) => x.id === id)).filter((x): x is HelpItem => !!x);
  return items.length
    ? `<div class="as-basis"><span>${t("as.basis")}</span>${items.map((it) => `<button type="button" class="as-cite" data-help="${it.id}">${esc(it.q)}</button>`).join("")}</div>`
    : "";
};
/** 按鈕下方的全文（新內文）最多顯示幾個字 */
const DETAIL_MAX = 600;
/** 代操作：每一步一顆按鈕（顯示時先對照一次節點，對不到的按鈕停用並說明原因） */
const opList: AssistOp[] = [];
function opButtons(ops: AssistOp[], dropped = 0): string {
  if (!ops.length) return "";
  let h = `<div class="as-ops"><div class="as-ops-h">${t("as.ops")}</div>`;
  // 同一次回答裡新增的節點、新增或改名的分頁：後面的步驟用新的名稱，先不要停用
  const named = ops.flatMap((o) => {
    const i = opDef(o.op)?.names;
    return i == null ? [] : [o.args[i]];
  });
  const pending = new Set(named.filter(Boolean).map((s) => s.trim().toLowerCase()));
  for (const op of ops) {
    const r = resolveOp(hooks.ops, op.op, op.args, pending);
    if (!r) continue;
    const i = opList.push(op) - 1;
    const target = r.peek ? ` data-peek="${esc(JSON.stringify(r.peek))}"` : "";
    const detail = r.detail ? `<div class="as-op-d">${esc(r.detail.length > DETAIL_MAX ? r.detail.slice(0, DETAIL_MAX) + "…" : r.detail)}</div>` : "";
    h += `<button type="button" class="as-op${r.def.danger ? " danger" : ""}" data-op="${i}"${target}${r.error ? " disabled" : ""} title="${esc(r.error ?? "")}"><span>▶</span><span class="as-op-t">${esc(r.text)}${detail}</span>${r.error ? `<small>${esc(r.error)}</small>` : ""}</button>`;
  }
  if (dropped) h += `<div class="as-ops-more">${esc(t("as.ops.more", { n: ops.length + dropped, max: MAX_OPS }))}</div>`;
  return h + "</div>";
}

async function runOp(b: HTMLButtonElement) {
  const op = opList[Number(b.dataset.op)];
  if (!op || b.classList.contains("done")) return;
  // 按下時重新對照（前面的步驟可能新增了節點、切換了分頁）
  const r = resolveOp(hooks.ops, op.op, op.args);
  if (!r) return;
  if (r.error) return toast(r.error);
  if (r.def.danger && !(await ask({ title: t("as.confirm.title", { name: r.text }), msg: t(r.def.confirm ?? "as.op.confirm", { what: r.text }), ok: t("as.confirm.ok"), danger: true }))) return;
  const err = await exec(b, r, true);
  if (err) toast(err);
}

/** 執行一步並把按鈕標成做過；ownUndo：一步動好幾個節點時自己記一個復原點。失敗時回傳原因 */
async function exec(b: HTMLButtonElement, r: ResolvedOp, ownUndo: boolean): Promise<string | null> {
  b.disabled = true;
  const end = ownUndo && r.def.batch && r.count > 1 ? hooks.ops.batch(t("hist.assist", { what: r.text })) : null;
  try {
    const ok = await r.def.run(hooks.ops, r.values);
    b.classList.add("done");
    b.querySelector("span")!.textContent = ok === false ? "–" : "✓";
    if (ok === false) b.title = t("as.op.noop");
    return null;
  } catch (e) {
    b.disabled = false;
    return (e as Error).message;
  } finally {
    end?.();
  }
}

/**
 * 授權給 AI 的分頁：在授權範圍內的步驟（新增與補充）不用按，依序直接執行，整次一個復原點；
 * 其他步驟（刪除、移除、改使用者寫的內容、分頁操作）照樣留按鈕。最後在步驟上方回報做了幾步。
 */
async function autoRun(out: HTMLElement): Promise<void> {
  const box = out.querySelector<HTMLElement>(".as-ops");
  if (!box || !hooks.ops.authorized()) return;
  let end: (() => void) | null = null;
  let done = 0;
  let failed = 0;
  try {
    for (const b of box.querySelectorAll<HTMLButtonElement>(".as-op[data-op]")) {
      const op = opList[Number(b.dataset.op)];
      // 每一步都重新對照：前面的步驟可能剛新增了後面要用的節點
      const r = op && resolveOp(hooks.ops, op.op, op.args);
      if (!r || !autoAllowed(hooks.ops, r)) continue;
      end ??= hooks.ops.batch(t("hist.assistAuto"));
      const err = await exec(b, r, false);
      if (!err) {
        done++;
        b.querySelector("small")?.remove();
        continue;
      }
      failed++;
      b.querySelector("small")?.remove();
      b.insertAdjacentHTML("beforeend", `<small>${esc(err)}</small>`);
    }
  } finally {
    end?.();
  }
  const left = [...box.querySelectorAll<HTMLButtonElement>(".as-op[data-op]")].filter((b) => !b.classList.contains("done")).length - failed;
  // 一步都沒自動執行（例如只有刪除）時也要說明為什麼還要自己按
  const lines =
    done || failed
      ? [t("as.auto.done", { n: done }), ...(failed ? [t("as.auto.fail", { n: failed })] : []), ...(left > 0 ? [t("as.auto.left", { n: left })] : [])]
      : left > 0
        ? [t("as.auto.none", { n: left })]
        : [];
  if (!lines.length) return;
  box.querySelector(".as-ops-h")!.insertAdjacentHTML("afterend", `<div class="as-auto">${lines.map(esc).join("<br>")}</div>`);
}

const refButtons = (refs: HelpRef[]) => {
  const h = refs.map(refButton).join("");
  return h ? `<div class="hp-acts">${h}</div>` : "";
};

function addTurn(q: string): HTMLElement {
  if ($("asOut").querySelector(".as-hint")) $("asOut").innerHTML = "";
  const el = document.createElement("div");
  el.className = "as-turn";
  el.innerHTML = `<div class="as-q">${esc(q)}</div><div class="as-a"></div>`;
  $("asOut").appendChild(el);
  return el.querySelector<HTMLElement>(".as-a")!;
}

const scrollEnd = () => ($("asOut").scrollTop = $("asOut").scrollHeight);

async function send(question: string) {
  const q = question.trim();
  if (!q || running) return;
  $<HTMLTextAreaElement>("asInput").value = "";
  const out = addTurn(q);
  // 找相關的說明：這一句找不到時，連同上一個問題一起找（追問「那要怎麼做？」這類）
  let items = searchHelp(q, { limit: TOP_K });
  if (!items.length && history.length) items = searchHelp(`${history[history.length - 1].q} ${q}`, { limit: TOP_K });

  if (!aiReady()) {
    out.innerHTML =
      `<p class="as-note">${t(aiOff() ? "as.aiOff" : "as.noAi")}</p>` +
      (items.length ? items.slice(0, 3).map((it, i) => helpItemHtml(it, i === 0)).join("") : `<p>${t("as.none")}</p>`) +
      `<div class="hp-acts">${refButton({ kind: "set", id: "ai" })}</div>`;
    scrollEnd();
    return;
  }

  const id = `assist-${Date.now()}`;
  running = id;
  setBusy(true);
  out.innerHTML = `<p class="as-wait">${t("as.thinking")}</p>`;
  let raw = "";
  try {
    const state = hooks.state();
    // 問題裡指名的節點才給內文（要重寫或補充時用）；這次沒指名時沿用上一個問題指名的（追問「再短一點」）
    let named = pickNamed(q, state.titles);
    if (!named.length && history.length) named = pickNamed(history[history.length - 1].q, state.titles);
    const bodies = state.locked ? [] : hooks.bodies(named);
    const kb = await kbFor("assist", q);
    const msgs = buildMessages({ question: q, items, state, actions: actionList(), history, bodies, kb: kbPromptBlock(kb) });
    raw = await chatStream(
      msgs,
      (piece) => {
        raw += piece;
        out.innerHTML = answerHtml(kbInline(visibleText(raw), kb));
        scrollEnd();
      },
      { feature: "assist", requestId: id },
    );
    const known = new Set(items.map((x) => x.id));
    const r = parseReply(raw, known, OP_IDS);
    // 說了要動手卻沒寫標記：再問一次、只要標記
    if (!r.ops.length && promisesOps(r.text)) {
      out.innerHTML = answerHtml(r.text) + `<p class="as-wait">${t("as.repairing")}</p>`;
      const fix = await chatStream(repairMessages(msgs, raw), () => {}, { feature: "assist", requestId: id });
      const f = parseReply(fix, known, OP_IDS);
      r.ops = f.ops;
      r.dropped = f.dropped;
    }
    // [K1] 換成看得懂的出處（追問時模型看到的也是出處文字）
    const kbUsed = kbCited(r.text, kb);
    r.text = kbInline(r.text, kb);
    out.innerHTML = answerHtml(r.text) + opButtons(r.ops, r.dropped) + kbSourcesHtml(kbUsed, kb) + refButtons(r.refs) + citeLinks(r.cites);
    await autoRun(out);
    history.push({ q, a: [r.text, ...r.ops.map((o) => `[[do:${[o.op, ...o.args].join("|")}]]`)].join("\n") });
  } catch (e) {
    const stopped = isAborted(e);
    out.innerHTML = (raw ? answerHtml(visibleText(raw)) : "") + `<p class="as-note">${stopped ? t("common.stopped") : esc(t("as.fail", { err: (e as Error).message }))}</p>`;
  } finally {
    running = null;
    setBusy(false);
    scrollEnd();
  }
}

function setBusy(on: boolean) {
  $("asSend").textContent = on ? t("common.stop") : t("as.send");
  $("asBox").classList.toggle("busy", on);
}

/** 按下功能按鈕：會改動資料的功能先確認，再關掉助手面板執行 */
async function run(b: HTMLElement) {
  const act = b.dataset.act;
  if (act && (DANGER_ACTIONS as readonly string[]).includes(act)) {
    const name = t(quickAction(act)!.label);
    if (!(await ask({ title: t("as.confirm.title", { name }), msg: t("as.confirm.msg", { name }), ok: t("as.confirm.ok"), danger: true }))) return;
  }
  if (act) closeAssist();
  runRef(b);
}

export function initAssistant(h: AssistHooks): void {
  hooks = h;
  $("btnAssist").addEventListener("click", () => void toggleAssist());
  $("asClose").addEventListener("click", closeAssist);
  $("asClear").addEventListener("click", () => {
    if (running) void cancel(running);
    history = [];
    opList.length = 0;
    renderHint();
  });
  $("asSend").addEventListener("click", () => {
    if (running) void cancel(running);
    else void send($<HTMLTextAreaElement>("asInput").value);
  });
  $("asInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void send($<HTMLTextAreaElement>("asInput").value);
    }
  });
  // 滑鼠停在操作按鈕上：在圖上標出那一步的對象——節點（和索引相同）、連結（畫成實線）、格子或區塊（虛線框）
  let peeking: string | null = null;
  const peek = (key: string | null) => {
    if (key === peeking) return;
    peeking = key;
    hooks.ops.peek?.(key ? JSON.parse(key) : null);
  };
  $("asOut").addEventListener("mouseover", (e) => peek((e.target as Element).closest<HTMLElement>("[data-peek]")?.dataset.peek ?? null));
  $("asOut").addEventListener("mouseleave", () => peek(null));
  $("asOut").addEventListener("click", (e) => {
    const el = e.target as Element;
    if (kbSourceClick(el)) return;
    const ex = el.closest<HTMLElement>("[data-ex]");
    if (ex) return void send(ex.dataset.ex!);
    const cite = el.closest<HTMLElement>("[data-help]");
    if (cite) return openSettings("help", cite.dataset.help);
    const op = el.closest<HTMLButtonElement>("[data-op]");
    if (op) return void runOp(op);
    const go = el.closest<HTMLElement>(".hp-go");
    if (go) void run(go);
  });
  onAiReadyChange(() => {
    if ($("asOut").querySelector(".as-hint")) renderHint();
  });
  onLangChange(() => {
    if ($("asOut").querySelector(".as-hint")) renderHint();
    setBusy(!!running);
  });
  // 說明 Q&A 在第一次用到時才解析；這裡先暖身，第一個問題不用等
  void Promise.resolve().then(() => helpDoc());
}

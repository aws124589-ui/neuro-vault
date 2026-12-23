/**
 * 問答面板：用目前分頁的筆記回答問題，答案附上引用的節點與出處，並在圖上亮出推論路徑。
 * 回答會自動和引用的筆記比對（數字是否找得到、內容是否相關），有疑慮時標示出來。
 * 範圍可以是整個分頁，或只聚焦在激活的節點（延伸 0～2 層相連的節點）（送給模型的內容更少、更準）。
 * 個人知識庫（RAG）設定成問答也查時，回答前先找出相關段落一起給模型，回答下面列出用到的段落與出處。
 * 問答紀錄不儲存（規格）。
 */
import { type KbPassage, dropKbSentences, kbCited, kbInline, kbPromptBlock } from "../ai/kb-context";
import { bindKbScope, kbFor, kbOn, kbScopeHtml, kbSourceClick, kbSourcesHtml } from "./kb-cite";
import { activeLabel, aiReady, cancel, chatJson, chatStream, isAborted } from "../ai/client";
import { type DraftNode, GraphStreamParser, type StreamEvent, withGraphRules } from "../ai/graph-stream";
import { type CheckIssue, type QaAnswer, type QaNode, buildQaPrompt, checkAnswer, parseAnswer, retrieve, scopeContext, splitCites } from "../ai/qa";
import type { QaContext } from "../app/graph-editor";
import type { PathHighlight } from "../canvas/draw-graph";
import { editorState } from "../state/editor";
import { $ } from "./dom";
import { notReadyHtml, onAiReadyChange } from "./ai-ready";
import { toast } from "./toast";
import { citeRe, labelIndex, labelOf, nodeLabel } from "../core/node-label";
import { clearDrafts, draftCount, markDraft, renderDrafts, setDraftHost } from "./draft-list";
import type { CiteView } from "./node-panel";
import { t as tr } from "../i18n";
import { mdHtml, withCaret } from "./markdown";
import { extractEvents, openLevelMenu, renderLevelButton, wantsExtract } from "./build-level";
import { settings } from "../state/settings";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export interface QaHooks {
  /** 目前分頁的筆記、關係，以及節點的出處文字 */
  context(): QaContext;
  /** 在圖上亮出節點與路徑；null 表示清除。onStep：使用者在圖上點了第 i 段路徑（-1 表示收起） */
  highlight(h: PathHighlight | null, onStep?: (i: number) => void): void;
  /** 點開第 i 段路徑的理由並把視角移過去；null 表示收起 */
  focusStep(i: number | null, leftInset: number): void;
  /** 把視角移到這些節點；leftInset：問答面板擋住的寬度 */
  focus(ids: string[], leftInset: number): void;
  /** 選取節點 */
  pick(id: string): void;
  citesOf(nodeId: string): CiteView[];
  openCite(citeId: string): void;
  nodeInfo(id: string): { label: string; title: string; color: string } | null;
  clearActive(): void;
  /** 邊答邊建圖：加入草稿 */
  draftAdd(ev: StreamEvent): void;
  /** 目前圖上的草稿（不重複建立） */
  drafts(): DraftNode[];
  onDraftClick(cb: ((key: string | null) => void) | null): void;
  /** 在圖上預覽聚焦的範圍（範圍外變暗）；null 表示不顯示 */
  setScope(scope: Map<string, number> | null): void;
}

let hooks: QaHooks;
let busy = false;
/** 串流中的請求（可以按「停止」中止） */
let streaming: string | null = null;
let last: { q: string; a: QaAnswer; issues: CheckIssue[]; focused: boolean; kb: KbPassage[]; kbUsed: KbPassage[] } | null = null;
/** 這一輪查到的個人知識庫段落（串流中顯示出處用） */
let liveKb: KbPassage[] = [];
/** 目前點開的路徑線段 */
let step: number | null = null;
/** 範圍：整個分頁或激活節點；picked：使用者自己選過（否則有激活節點時自動切到聚焦） */
const scope = { mode: "all" as "all" | "active", hops: 1 as 0 | 1 | 2, picked: false };

interface Plan {
  ctx: QaNode[];
  depth: Map<string, number> | null;
  dropped: number;
  chars: number;
  active: number;
}

/** 依目前的範圍設定，算出這次要給模型看的筆記 */
function plan(question: string): Plan {
  const cx = hooks.context();
  const ids = new Set(cx.nodes.map((n) => n.id));
  const active = editorState.get().active.filter((id) => ids.has(id));
  if (!active.length) scope.mode = "all";
  else if (!scope.picked) scope.mode = "active";
  let ctx: QaNode[];
  let depth: Map<string, number> | null = null;
  let dropped = 0;
  if (scope.mode === "active") {
    const s = scopeContext(question, active, cx.nodes, cx.relations, scope.hops);
    ctx = s.nodes.map((n) => ({ node: n, cites: cx.citeText(n.id), depth: s.depth.get(n.id) }));
    depth = s.depth;
    dropped = s.dropped;
  } else ctx = retrieve(question, cx.nodes, cx.relations).map((n) => ({ node: n, cites: cx.citeText(n.id) }));
  const chars = buildQaPrompt(question || "？", ctx, cx.relations).reduce((a, m) => a + m.content.length, 0);
  return { ctx, depth, dropped, chars, active: active.length };
}

function renderScope() {
  // 正在改知識庫的段數：先不重畫（重畫會把輸入框換掉）
  if (!qaOpen() || $("qaScope").querySelector(".sc-kin")) return;
  const p = plan($<HTMLInputElement>("qaInput").value.trim());
  const on = (b: boolean) => (b ? " on" : "");
  let h =
    `<div class="qa-scope-row"><span class="field-label">${tr("qa.scope")}</span>` +
    `<button type="button" data-scope="all" class="${on(scope.mode === "all")}">${tr("qa.scope.all")}</button>` +
    `<button type="button" data-scope="active" class="${on(scope.mode === "active")}"${p.active ? "" : " disabled"}>${tr("qa.scope.active", { n: p.active })}</button>`;
  if (scope.mode === "active")
    h +=
      `<span class="qa-sep">${tr("qa.scope.extend")}</span>` +
      `<button type="button" data-hops="0" class="${on(scope.hops === 0)}" title="${tr("qa.hop0.title")}">${tr("qa.hop0")}</button>` +
      `<button type="button" data-hops="1" class="${on(scope.hops === 1)}">${tr("qa.hop1")}</button><button type="button" data-hops="2" class="${on(scope.hops === 2)}">${tr("qa.hop2")}</button>`;
  h += "</div>";
  h += p.active
    ? `<div class="qa-scope-info">${tr("qa.scope.info", { n: p.ctx.length, chars: p.chars.toLocaleString() })}${p.dropped ? tr("qa.scope.dropped", { n: p.dropped }) : ""}<a data-clear>${tr("qa.clearActive")}</a></div>`
    : `<div class="qa-scope-info">${tr("qa.scope.info", { n: p.ctx.length, chars: p.chars.toLocaleString() })}<br><small>${tr("qa.scope.tip")}</small></div>`;
  const kb = kbScopeHtml("qa");
  if (kb) h += `<div class="qa-scope-info">${kb}</div>`;
  $("qaScope").innerHTML = h;
  // 還沒有問答結果亮在圖上時，預覽範圍
  hooks.setScope(p.depth);
}

export function qaOpen(): boolean {
  return $("qaBox").classList.contains("show");
}

export function openQa(): void {
  $("qaBox").classList.add("show");
  setDraftHost("qaDrafts");
  render();
  renderScope();
  // 文件節點的檔案讀好之後，字數才準
  void hooks.context().loadFiles().then(() => qaOpen() && renderScope());
  setTimeout(() => $("qaInput").focus(), 30);
}

/** 切換分頁時：關閉面板並丟掉上一個分頁的回答與草稿 */
export function resetQa(): void {
  if (streaming) void cancel(streaming);
  if (qaOpen()) closeQa();
  last = null;
  clearDrafts();
}

/** 關閉面板：還沒決定的草稿留在圖上（點草稿或重新打開問答再決定；切換分頁時才丟掉） */
export async function requestCloseQa(): Promise<void> {
  if (streaming) void cancel(streaming);
  const n = draftCount();
  closeQa();
  if (n) toast(tr("qa.draftsKept", { n }));
}

export function closeQa(): void {
  $("qaBox").classList.remove("show");
  hooks.highlight(null);
  hooks.setScope(null);
  step = null;
  scope.picked = false;
}

const inset = () => $("qaBox").getBoundingClientRect().right;

function chip(id: string): string {
  const n = hooks.nodeInfo(id);
  if (!n) return "";
  return `<a class="nref" data-id="${id}" style="--c:${n.color}" title="${esc(n.title)}">${esc(n.title || n.label)}</a>`;
}

function citeLinks(cs: CiteView[]): string {
  return cs
    .map(
      (c) =>
        `<div class="doc"><span class="di">${c.icon}</span><a class="dl" data-cite="${c.id}">${esc(c.title)}${c.loc ? ` <em>${esc(c.loc)}</em>` : ""}</a>` +
        (c.quote ? `<div class="cite-quote" data-cite="${c.id}" title="${tr("panel.cite.quote")}">${tr("common.quote", { s: esc(c.quote) })}</div>` : "") +
        "</div>",
    )
    .join("");
}

/** 推論路徑：每一步的節點與理由；第 2 步起可以點，在圖上點開那一段。 */
function pathHtml(a: QaAnswer): string {
  if (a.path.length < 2) return "";
  const rows = a.path
    .map((id, i) => {
      const why = a.why[i] ? `<span class="qa-why">${esc(a.why[i])}</span>` : "";
      const on = step != null && step === i - 1 ? " on" : "";
      return `<div class="qa-step${on}"${i ? ` data-step="${i - 1}" title="${tr("qa.step.title")}"` : ""}><span class="qa-num">${i + 1}</span>${chip(id)}${why}</div>`;
    })
    .join("");
  return `<div class="qa-sec"><span class="field-label">${tr("qa.path")}</span><div class="qa-steps">${rows}</div></div>`;
}

function checkHtml(a: QaAnswer, issues: CheckIssue[], kbUsed = 0): string {
  if (!a.used.length && kbUsed) return "";
  if (!a.used.length) return `<div class="qa-check">${tr("qa.check.none")}</div>`;
  if (!issues.length) return `<div class="qa-check ok">${tr("qa.check.ok")}</div>`;
  const item = (x: CheckIssue) => {
    const why = x.uncited
      ? tr("qa.check.uncited")
      : [x.missing.length ? tr("qa.check.missing", { nums: x.missing.map(esc).join(tr("common.listSep")) }) : "", x.weak ? tr("qa.check.weak") : ""].filter(Boolean).join(tr("qa.check.sep"));
    return `<li><q>${esc(x.sentence.length > 40 ? x.sentence.slice(0, 39) + "…" : x.sentence)}</q>${why}</li>`;
  };
  return `<div class="qa-check"><b>${tr("qa.check.head")}</b><ul>${issues.map(item).join("")}</ul></div>`;
}

function render(status = "") {
  const out = $("qaOut");
  // 沒設定 AI 時「問」按不下去（提示裡有前往設定的按鈕）
  $<HTMLButtonElement>("qaAsk").disabled = !aiReady() && !busy;
  if (!aiReady()) {
    out.innerHTML = notReadyHtml();
    return;
  }
  if (busy) {
    out.innerHTML = `<div class="qa-status">${esc(status || tr("qa.thinking"))}</div>`;
    return;
  }
  if (!last) {
    out.innerHTML = `<div class="qa-hint">${tr("qa.hint")}<br><small>${esc(activeLabel())}</small></div>`;
    return;
  }
  const { a, issues, kb, kbUsed } = last;
  // 答案中的 [N-05] 換成可以點的節點
  const bySeq = new Map<string, string>();
  for (const id of a.used) {
    const info = hooks.nodeInfo(id);
    if (info) bySeq.set(info.label, id);
  }
  const answer = mdHtml(kbInline(a.answer, kb), {
    re: citeRe(),
    html: (m) => {
      const id = bySeq.get(labelOf(m[1], m[2]));
      return id ? chip(id) : null;
    },
  });
  const seen = new Set<string>();
  const cites = a.used
    .flatMap((id) => hooks.citesOf(id))
    .filter((c) => {
      const k = c.title + c.loc + c.quote;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  out.innerHTML =
    `<div class="qa-answer md">${answer}</div>` +
    checkHtml(a, issues, kbUsed.length) +
    pathHtml(a) +
    (a.used.length ? `<div class="qa-sec"><span class="field-label">${tr("qa.used")}</span><div class="qa-used">${a.used.map(chip).join("")}</div></div>` : "") +
    (cites.length ? `<div class="qa-sec"><span class="field-label">${tr("qa.sources")}</span>${citeLinks(cites)}</div>` : "") +
    kbSourcesHtml(kbUsed, kb) +
    (a.confidence != null ? `<div class="qa-conf">${tr("qa.conf", { n: Math.round(a.confidence * 100) })}</div>` : "") +
    (!a.used.length && last.focused ? `<button type="button" class="qa-retry" data-retry>${tr("qa.retry")}</button>` : "");
}

/** 面板標出第 i 段路徑對應的那一步（-1 表示都不標） */
function markStep(i: number) {
  step = i < 0 ? null : i;
  for (const el of $("qaOut").querySelectorAll<HTMLElement>(".qa-step")) {
    const on = step != null && el.dataset.step === String(step);
    el.classList.toggle("on", on);
    if (on) el.scrollIntoView({ block: "nearest" });
  }
}

/** 拿掉標記行後留下的多餘空行 */
const tidy = (t: string) => t.replace(/\n{3,}/g, "\n\n").trim();

/** 串流中的回答：文字逐字出現，[N-xx] 換成節點 */
function renderLive(text: string, drafts: number, done = false, note?: string) {
  const index = labelIndex(hooks.context().nodes);
  const html = mdHtml(kbInline(splitCites(tidy(text)), liveKb), {
    re: citeRe(),
    html: (m) => {
      const id = index.get(labelOf(m[1], m[2]));
      return id ? chip(id) : null;
    },
  });
  $("qaOut").innerHTML =
    `<div class="qa-answer md">${done ? html : withCaret(html, '<span class="qa-caret">▍</span>')}</div>` +
    (note ? `<div class="qa-status">${esc(note)}</div>` : done ? "" : `<div class="qa-status">${tr("qa.answering")}${drafts ? tr("qa.grown", { n: drafts }) : ""}</div>`);
}

function setAskButton(stop: boolean) {
  const b = $("qaAsk");
  b.textContent = tr(stop ? "common.stop" : "common.ask");
  b.classList.toggle("stop", stop);
}

/** 邊答邊建圖：串流回答，同時把標記行變成圖上的草稿。 */
async function askLive(q: string, cx: QaContext, p: Plan, kb: string) {
  const ctx = p.ctx.map((c) => c.node);
  const parser = new GraphStreamParser({ nodes: cx.nodes.map((n) => ({ id: n.id, type: n.type, seq: n.seq, title: n.title })), linked: cx.linked, drafts: hooks.drafts() });
  let text = "";
  let path: string[] = [];
  let grown = 0;
  let frame = 0;
  const handle = (evs: StreamEvent[]) => {
    for (const e of evs) {
      if (e.type === "text") text += e.text;
      else if (e.type === "path") path = e.ids;
      else {
        hooks.draftAdd(e);
        if (e.type === "node") grown++;
      }
    }
    if (evs.some((e) => e.type !== "text")) renderDrafts();
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      if (streaming) renderLive(text, grown);
    });
  };
  const id = crypto.randomUUID();
  streaming = id;
  setAskButton(true);
  renderLive("", 0);
  let stopped = false;
  try {
    await chatStream(withGraphRules(buildQaPrompt(q, p.ctx, cx.relations, kb), settings.get().buildLevel), (piece) => handle(parser.feed(piece)), { requestId: id, feature: "qa" });
    handle(parser.end());
    // 建圖強度「積極」：回答完再補抽專有名詞（可以按停止）
    if (wantsExtract() && text.trim()) {
      renderLive(text, grown, true, tr("chat.extracting"));
      handle(await extractEvents(tidy(text), hooks.context(), hooks.drafts(), id));
    }
  } catch (e) {
    if (!isAborted(e)) throw e;
    stopped = true;
    handle(parser.end());
  } finally {
    streaming = null;
    setAskButton(false);
  }
  const labelOfId = new Map(cx.nodes.map((n) => [n.id, nodeLabel(n)]));
  const a = parseAnswer({ answer: tidy(text) + (stopped ? `\n${tr("common.stopped")}` : ""), nodes: [], path: path.map((x) => labelOfId.get(x)) }, ctx);
  return a;
}

async function ask() {
  if (streaming) {
    void cancel(streaming);
    return;
  }
  const q = $<HTMLInputElement>("qaInput").value.trim();
  if (!q || busy || !aiReady()) return;
  const cx = hooks.context();
  if (!cx.nodes.length && !kbOn("qa")) {
    $("qaOut").innerHTML = `<div class="qa-status">${tr("qa.noNotes")}</div>`;
    return;
  }
  busy = true;
  step = null;
  hooks.highlight(null);
  if (kbOn("qa")) render(tr("kb.searching"));
  const kb = await kbFor("qa", q);
  liveKb = kb;
  if (!cx.nodes.length && !kb.length) {
    busy = false;
    $("qaOut").innerHTML = `<div class="qa-status">${tr("qa.noNotes")}</div>`;
    return;
  }
  // 文件節點：先讀好它的檔案（內文就是檔案的文字）
  const unread = await cx.loadFiles();
  if (unread.length) toast(tr("chat.file.nodeFail", { list: unread.join(tr("common.listSep")) }));
  const p = plan(q);
  const ctx = p.ctx.map((c) => c.node);
  const live = $<HTMLInputElement>("qaLive").checked;
  render(tr(scope.mode === "active" ? "qa.thinkingFocus" : "qa.thinkingN", { n: ctx.length }));
  try {
    const kbText = kbPromptBlock(kb);
    const a = live ? await askLive(q, cx, p, kbText) : parseAnswer(await chatJson(buildQaPrompt(q, p.ctx, cx.relations, kbText), { feature: "qa", temperature: 0.2 }), ctx);
    // 引用個人知識庫的句子不做「數字對不對得上筆記」的檢查
    const issues = checkAnswer(dropKbSentences(a.answer), labelIndex(ctx), cx.textOf);
    last = { q, a, issues, focused: scope.mode === "active", kb, kbUsed: kbCited(a.answer, kb) };
    busy = false;
    render();
    if (a.used.length) {
      hooks.highlight({ nodes: new Set(a.used), path: a.path, why: a.why, focus: null }, markStep);
      hooks.focus(a.path.length ? a.path : a.used, inset());
    }
  } catch (e) {
    busy = false;
    $("qaOut").innerHTML = `<div class="imp-err">✘ ${esc((e as Error).message)}</div>`;
  }
}

export function initQa(h: QaHooks): void {
  hooks = h;
  $("qaAsk").addEventListener("click", () => void ask());
  // 建圖強度：和對話共用同一個設定
  const renderLevel = () => renderLevelButton($("qaLevel"), $<HTMLInputElement>("qaLive").checked);
  $("qaLevel").addEventListener("click", () => openLevelMenu($("qaLevel"), $<HTMLInputElement>("qaLive")));
  $("qaLive").addEventListener("change", renderLevel);
  settings.subscribe(renderLevel);
  renderLevel();
  onAiReadyChange(() => {
    if (!busy) render();
  });
  $("qaInput").addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") {
      e.preventDefault();
      void ask();
    } else if (e.key === "Escape") void requestCloseQa();
  });
  $("qaClose").addEventListener("click", () => void requestCloseQa());
  // 在圖上點草稿：面板沒開時打開問答，才看得到草稿清單
  hooks.onDraftClick((key) => {
    if (key && !qaOpen()) openQa();
    markDraft(key);
  });
  let typing = 0;
  $("qaInput").addEventListener("input", () => {
    clearTimeout(typing);
    typing = window.setTimeout(renderScope, 300);
  });
  // 激活的節點改變時更新範圍（editorState 其他欄位變動很頻繁，只看 active 是否換了）
  let lastActive = editorState.get().active;
  editorState.subscribe((s) => {
    if (s.active === lastActive) return;
    lastActive = s.active;
    if (!s.active.length) scope.picked = false;
    renderScope();
  });
  $("qaScope").addEventListener("click", (e) => {
    const b = (e.target as Element).closest<HTMLElement>("[data-scope],[data-hops],[data-clear]");
    if (!b) return;
    if (b.dataset.scope) {
      scope.mode = b.dataset.scope as "all" | "active";
      scope.picked = true;
    } else if (b.dataset.hops) scope.hops = Number(b.dataset.hops) as 0 | 1 | 2;
    else hooks.clearActive();
    renderScope();
  });
  bindKbScope($("qaScope"), "qa", renderScope);
  $("qaOut").addEventListener("click", (e) => {
    const t = e.target as Element;
    if (kbSourceClick(t)) return;
    const ref = t.closest<HTMLElement>(".nref");
    if (ref?.dataset.id) return hooks.pick(ref.dataset.id);
    const c = t.closest<HTMLElement>("[data-cite]");
    if (c?.dataset.cite) return hooks.openCite(c.dataset.cite);
    if (t.closest("[data-retry]")) {
      scope.mode = "all";
      scope.picked = true;
      renderScope();
      return void ask();
    }
    const s = t.closest<HTMLElement>("[data-step]");
    if (s?.dataset.step) {
      const i = Number(s.dataset.step);
      const next = step === i ? null : i;
      hooks.focusStep(next, inset());
      markStep(next ?? -1);
    }
  });
}

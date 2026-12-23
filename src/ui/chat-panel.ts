/**
 * 對話面板：和 AI 多輪討論這個分頁的主題，邊聊邊把討論長成知識圖。
 * - 每一輪重新挑出相關的筆記（有激活的節點時聚焦在它們與相連 1 層）
 * - 回答中的標記行變成草稿：新節點、新連結、補進既有筆記的內文，勾選後才寫入（可以選擇自動加入）
 * - 回答引用的筆記在圖上亮起來
 * 整頁顯示；關閉只是收起來（對話與草稿保留，回到圖上可以看草稿），按「新對話」或切換分頁才清除。
 * 對話紀錄存在知識庫裡（規格 §2.8；可以在設定關閉），左側列出這個分頁的紀錄，可以打開繼續。問答不保存。
 * 草稿不保存；失敗的回答不保存，中途停止的保存已收到的部分。
 * 最後一則回答下面有「↻ 重新回答」（再答一次／更精簡／更詳細），新的回答取代舊的（紀錄也跟著換）。
 * 送出鈕上方是情境鈕（問題、閒聊、討論、編寫代碼），會在系統提示詞加上對應的說明。
 * 可以附上檔案（📎 或拖進對話頁）：附上時詢問要不要建立成文件節點；檔案內容在這段對話的每一輪都會給 AI 參考。
 * 紀錄只存檔案的連結（規格 §2.8）。輸入框上方即時顯示這一輪會參考幾則筆記、約多少字。
 */
import { highlightCode } from "./code-hl";
import { BODY_CHARS, buildChatPrompt, CHAT_MODES, type ChatTurn, noteLimits, OVER_SHARE, type Regen, regenRequest } from "../ai/chat";
import { openPopMenu } from "./pop-menu";
import { mdHtml } from "./markdown";
import { extractEvents, openLevelMenu, renderLevelButton, wantsExtract } from "./build-level";
import { citeRe, idsIn, labelIndex, labelOf } from "../core/node-label";
import { activeConfig, activeLabel, aiReady, cancel, chatStream, hasVision, isAborted } from "../ai/client";
import { type Attached, fileChip, promptFiles, startLoad, toChatFile } from "./chat-files";
import { ask, askText } from "./dialog";
import { codeBlocks, codeBody, codeKey, parseCode, suggestCodeTitle } from "../core/code-body";
import { type ChatFile, isChatNode, isFileNode, isSealedNode, type PickedFile } from "../data/types";
import * as api from "../data/api";
import { settings } from "../state/settings";
import { initChatHistory, refreshHistory, renderHistory } from "./chat-history";
import { toast } from "./toast";
import { type DraftNode, GraphStreamParser, type Ref, type StreamEvent } from "../ai/graph-stream";
import { normKey } from "../doc/pipeline";
import { ALL_IF_AT_MOST, type QaNode, retrieve, scopeContext, splitCites } from "../ai/qa";
import type { QaContext } from "../app/graph-editor";
import type { LiveSession } from "../app/editor/live";
import type { PathHighlight } from "../canvas/draw-graph";
import { editorState } from "../state/editor";
import { $ } from "./dom";
import { notReadyHtml, onAiReadyChange } from "./ai-ready";
import { currentDrafts, forgetRecent, renderDrafts, setDraftHost } from "./draft-list";
import { type KbPassage, kbCited, kbInline, kbPromptBlock } from "../ai/kb-context";
import { bindKbScope, kbFor, kbScopeHtml, kbSourceClick, kbSourcesHtml } from "./kb-cite";
import { editInlineNumber } from "./inline-num";
import type { TreeEdge } from "../app/draft-tree";
import { nodeLabel } from "../core/node-label";
import { type RefRow, chatRefsOpen, closeChatRefs, refreshChatRefs, toggleChatRefs } from "./chat-refs";
import { onLangChange, t as tr } from "../i18n";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export interface ChatHooks {
  context(): QaContext;
  tabId(): string;
  tabName(): string;
  highlight(h: PathHighlight | null): void;
  pick(id: string): void;
  nodeInfo(id: string): { label: string; title: string; color: string } | null;
  draftAdd(ev: StreamEvent): void;
  /** 直接寫入：這一輪回答的事件一出現就寫進知識庫（一個復原點） */
  liveStart(what: string): LiveSession;
  /** 還沒加入的草稿節點（下一輪可以連到它們） */
  drafts(): DraftNode[];
  /** 把附上的檔案建立成文件節點 */
  addFileNode(file: ChatFile): Promise<string | null>;
  /** 把回答中的程式碼建立成程式碼節點，連到這則回答引用的筆記；回傳新節點的編號 */
  addCodeNode(code: { title: string; body: string; links: string[] }): Promise<string | null>;
  /** 用 AI 把紀錄裡的一段對話整理成節點 */
  organize(chatId: string): void;
  clearActive(): void;
}

interface Turn extends ChatTurn {
  /** 這一輪長出來的草稿 */
  grown?: { nodes: number; links: number; bodies: number };
  /** 這則回答長出的草稿事件（不存檔）：不小心捨棄時點「🌱 N 個節點」重新叫出來 */
  events?: StreamEvent[];
  /** 直接寫入（不經草稿）的一輪 */
  direct?: boolean;
  /** 正在從這則回答補抽名詞（建圖強度「積極」） */
  extracting?: boolean;
  error?: string;
  stopped?: boolean;
  /** 存進知識庫後的訊息 id（重新回答時用來刪掉舊的回答） */
  dbId?: string;
  /** 使用者訊息附上的檔案 */
  files?: Attached[];
  /** 訊息在對話紀錄裡的 seq（從紀錄打開的才有；出處「第幾則」用來捲到這裡） */
  seq?: number;
  /** 這一輪查到的個人知識庫段落與回答引用的段落（只在這次執行期間；存進紀錄的是換成出處文字的回答） */
  kb?: KbPassage[];
  kbUsed?: KbPassage[];
}

let hooks: ChatHooks;
let turns: Turn[] = [];
let streaming: string | null = null;
/** 目前對話在知識庫裡的 id；還沒存過是 null */
let chatId: string | null = null;
/** 依序寫入，避免使用者訊息與回答的順序對調 */
let saving: Promise<unknown> = Promise.resolve();
/** 使用者按了停止的那一輪（讀檔期間還沒送出請求，要自己檢查） */
let stopFor: string | null = null;
function stop() {
  if (!streaming) return;
  stopFor = streaming;
  void cancel(streaming);
}
/** 輸入框上方、下一則訊息要附上的檔案 */
let pending: Attached[] = [];

/** 把一則訊息存進目前的對話（第一則時建立對話）。保存關閉時不做事。 */
function save(turn: Turn, title: string) {
  if (!settings.get().saveChats || !turn.content.trim()) return;
  const tabId = hooks.tabId();
  saving = saving
    .then(async () => {
      if (!chatId) chatId = (await api.chats.create(tabId, title)).id;
      const files = turn.role === "user" ? (turn.files ?? []).map(toChatFile) : [];
      turn.dbId = (await api.chats.append(chatId, turn.role, turn.content, turn.role === "assistant" ? activeConfig().model : null, files)).id;
    })
    .catch((e: Error) => toast(tr("chat.hist.saveFail", { err: e.message })))
    .then(() => refreshHistory());
}

/** 從紀錄裡刪掉一則訊息（重新回答時換掉舊的回答） */
function unsave(turn: Turn) {
  saving = saving
    .then(() => (turn.dbId ? api.chats.removeMessage(turn.dbId) : undefined))
    .catch((e: Error) => toast(tr("chat.hist.saveFail", { err: e.message })));
}

/** 開始新的對話（畫面清空；舊的對話留在紀錄裡） */
function startNew() {
  stop();
  turns = [];
  chatId = null;
  pending = [];
  hooks.highlight(null);
  // 索引不再列出上一段對話直接寫入的節點；不參考的筆記恢復
  forgetRecent();
  skipped.clear();
  render();
  renderHistory();
  renderAttach();
}

/** 打開紀錄裡的一段對話，繼續聊 */
async function openSaved(id: string) {
  if (id === chatId) return;
  stop();
  try {
    const msgs = await api.chats.messages(id);
    // 附檔只存連結：依路徑重新讀檔（讀完再重畫，讀不到的標成紅色）
    turns = msgs.map((m) => ({
      role: m.role,
      content: m.content,
      dbId: m.id,
      seq: m.seq,
      files: m.files.map((f, i) => startLoad({ ...f }, () => api.chats.readFile(m.id, i), refresh)),
    }));
    chatId = id;
    hooks.highlight(null);
    // 參考範圍依這段對話的話題重算；上一段對話選了不參考的不帶過來
    skipped.clear();
    render();
    renderHistory();
    scheduleScope();
    $("chatInput").focus();
  } catch (e) {
    toast((e as Error).message);
  }
}

/** 設定頁刪掉了某一段對話：如果是目前的對話，對話頁重新開始 */
export function chatDeleted(id: string): void {
  if (id === chatId) startNew();
}

export const chatOpen = () => $("chatDlg").classList.contains("show");

export function openChat(): void {
  $("chatDlg").classList.add("show");
  $("chatTab").textContent = hooks.tabName();
  setDraftHost("chatDrafts");
  render();
  renderAttach();
  void refreshHistory();
  // 先讀好文件節點的檔案，參考範圍的字數才準
  void hooks.context().loadFiles().then(scheduleScope);
  setTimeout(() => $("chatInput").focus(), 30);
}

/** 打開對話頁並打開紀錄裡的某一段對話（對話搬家完成後用） */
export async function openChatAt(id: string, seq: number | null = null): Promise<void> {
  const exists = await api.chats
    .list(hooks.tabId())
    .then((l) => l.some((c) => c.id === id))
    .catch(() => true);
  if (!exists) return toast(tr("chat.gone"));
  openChat();
  await openSaved(id);
  if (seq == null) return;
  const el = $("chatLog").querySelector<HTMLElement>(`[data-seq="${seq}"]`);
  if (!el) return toast(tr("chat.msgGone", { n: seq }));
  el.scrollIntoView({ block: "center" });
  el.classList.add("flash");
  setTimeout(() => el.classList.remove("flash"), 1800);
}

/** 關閉（對話與草稿都保留，回到圖上可以看到草稿與亮起的節點；重新打開就能繼續） */
/** 知識庫變了（例如草稿加入成程式碼節點）：重畫訊息，程式碼區塊的「＋ 程式碼節點」換成「✓ C-01」 */
export function refreshChat(): void {
  if (chatOpen()) render();
}

export function closeChat(): void {
  closeChatRefs();
  // 回答引用的筆記亮著（其他變暗）：關掉對話時一起關掉，和問答一樣
  hooks.highlight(null);
  $("chatDlg").classList.remove("show");
}

/** 切換分頁時：對話屬於分頁，直接清掉 */
export function resetChat(): void {
  stop();
  turns = [];
  chatId = null;
  pending = [];
  if (chatOpen()) closeChat();
}

/** 讀檔完成：重畫訊息與附檔標籤 */
function refresh() {
  if (!chatOpen()) return;
  if (!streaming) render();
  renderAttach();
}

/** 輸入框上方的附檔標籤與參考範圍 */
function renderAttach() {
  $("chatFiles").innerHTML = pending.map((a, i) => fileChip(a, true, i)).join("");
  scheduleScope();
}

/**
 * 附上一個檔案（📎 選的或拖進來的）：開始讀檔，並詢問要不要建立成文件節點。
 * 選「只用在對話」時檔案只屬於這段對話（紀錄只存連結）。
 */
export async function attachToChat(p: PickedFile): Promise<void> {
  if (pending.some((a) => a.path === p.path)) return;
  const a = startLoad({ name: p.name, path: p.path, size: p.size }, () => api.docs.read(p.token), refresh);
  pending.push(a);
  renderAttach();
  const make = await ask({
    title: tr("chat.file.askTitle"),
    msg: tr("chat.file.ask", { name: p.name }),
    ok: tr("chat.file.makeNode"),
    cancelText: tr("chat.file.onlyChat"),
  });
  if (make) await hooks.addFileNode(toChatFile(a));
  $("chatInput").focus();
}

async function pickFile() {
  try {
    const p = await api.docs.pick();
    if (p) await attachToChat(p);
  } catch (e) {
    toast((e as Error).message);
  }
}

/** 這段對話附過的全部檔案（含還沒送出的） */
const allFiles = (): Attached[] => [...turns.flatMap((t) => t.files ?? []), ...pending];

/** 這一輪要給 AI 的附檔：已經建成文件節點、而且這一輪會參考到的檔案不重複給 */
function filesFor(notes: QaNode[], cx: QaContext) {
  const asNodes = new Set(notes.filter((n) => isFileNode(n.node)).map((n) => cx.filePath(n.node.id)));
  return promptFiles(
    allFiles().filter((a) => !asNodes.has(a.path)),
    activeConfig().ctx,
  );
}

let scopeTimer: number | undefined;
function scheduleScope() {
  clearTimeout(scopeTimer);
  scopeTimer = window.setTimeout(renderScope, 200);
}

/** 參考範圍：這一輪會給 AI 看幾則筆記、整份提示詞約多少字（和問答的顯示方式相同） */
/** 這一輪會參考的筆記（點 N 時列出，包含選了不參考的） */
let refRows: RefRow[] = [];
let refLinks: TreeEdge[] = [];
/** 使用者在參考清單選了不參考的筆記（這段對話裡一直不給 AI，開新對話時清掉） */
const skipped = new Set<string>();

function renderScope() {
  const el = $("chatScope");
  // 正在改知識庫的段數或激活層數：先不重畫（重畫會把輸入框換掉）
  if ($("chatKb").querySelector(".sc-kin") || $("chatFocus").querySelector(".sc-kin")) return;
  if (!chatOpen() || !aiReady()) {
    $("chatKb").textContent = "";
    $("chatFocus").textContent = "";
    return void (el.textContent = "");
  }
  const cx = hooks.context();
  const active = activeIds(cx);
  $("chatFocus").innerHTML = focusHtml(active.length);
  const msg = $<HTMLTextAreaElement>("chatInput").value.trim();
  const all = notesFor(msg, cx, false);
  const notes = all.filter((c) => !skipped.has(c.node.id));
  const pf = filesFor(notes, cx);
  const ctx = activeConfig().ctx;
  const chars = buildChatPrompt({
    history: toHistory(turns),
    message: msg,
    notes,
    relations: cx.relations,
    build: $<HTMLInputElement>("chatBuild").checked,
    drafts: hooks.drafts().map((d) => d.title),
    mode: settings.get().chatMode,
    files: pf.files,
    ctx,
  }).reduce((a, m) => a + m.content.length, 0);
  const limits = noteLimits(notes, ctx);
  refRows = all.map((c) => {
    const n = c.node;
    const body = n.body.replace(/\s+/g, " ").trim();
    // 不參考的筆記沒有分到字數上限，照一般筆記的上限估
    const cap = limits.get(n.id) ?? BODY_CHARS;
    return { id: n.id, title: n.title, chars: n.title.length + Math.min(body.length, cap), full: n.title.length + body.length, chat: isChatNode(n), type: n.type, status: n.status ?? null, label: nodeLabel(n), off: skipped.has(n.id) };
  });
  const inRefs = new Set(refRows.map((r) => r.id));
  refLinks = cx.relations.filter((r) => inRefs.has(r.from_id) && inRefs.has(r.to_id)).map((r) => ({ a: r.from_id, b: r.to_id, rel: r.type }));
  refreshChatRefs(refRows, refLinks);
  const focus = useFocus(active);
  // 沒有激活節點、分頁裡的對話節點又多到只能挑一部分給 AI：建議先激活要問的那幾段對話
  const many = !focus && cx.nodes.filter(isChatNode).length > ALL_IF_AT_MOST;
  // 本機模型：估計的字數（1 字約當 1 token）超過上下文長度的 8 成時提醒（線上服務沒有上下文長度，不提醒）
  const over = ctx != null && chars > ctx * OVER_SHARE;
  el.innerHTML =
    tr(focus ? (`chat.scope.focus${focusMode.hops}` as const) : "chat.scope", { n: notes.length, chars: chars.toLocaleString() }) +
    (over ? `<span class="sc-warn">${tr("chat.scope.over", { ctx: ctx.toLocaleString() })}</span>` : "") +
    (many ? tr("chat.scope.many") : "") +
    (pf.files.length || pf.images.length ? tr("chat.scope.files", { n: pf.files.length }) : "") +
    (pf.cut ? tr("chat.scope.cut") : "") +
    (pf.slow ? tr("chat.scope.images", { n: pf.images.length }) : "");
  el.title = el.textContent ?? "";
  // 知識庫的勾選與段數放在參考範圍後面的獨立區塊（參考範圍太長時會被截斷，這裡不會）
  $("chatKb").innerHTML = kbScopeHtml("chat");
  const n = el.querySelector("b");
  if (n) {
    n.classList.add("sc-n");
    n.title = tr("chat.scope.n.title");
  }
}

const tidy = (t: string) => t.replace(/\n{3,}/g, "\n\n").trim();

function chip(id: string): string {
  const n = hooks.nodeInfo(id);
  if (!n) return "";
  return `<a class="nref" data-id="${id}" style="--c:${n.color}" title="${esc(n.label)}">${esc(n.title || n.label)}</a>`;
}

/**
 * 回答的文字：程式碼區塊（```）顯示成方塊，可以複製、建立成程式碼節點（串流中不能建立）；
 * 其他文字把 [N-05]、[C-01] 換成節點標籤。
 */
function textHtml(t: Turn, live: boolean): string {
  // 串流中的 [K1] 先換成出處文字（回答完會直接換掉再存）
  const parts = tidy(t.kb ? kbInline(t.content, t.kb) : t.content).split(/(```[\w+#.-]*\n?[\s\S]*?(?:```|$))/);
  const byCode = parts.length > 1 && !live ? codeNodesByCode() : null;
  let k = 0;
  return parts
    .map((p) => {
      const m = /^```([\w+#.-]*)\n?([\s\S]*?)(?:```)?$/.exec(p);
      if (!m || !p.startsWith("```")) return plainHtml(p);
      const i = k++;
      const made = madeLabel(byCode, m[2]);
      const mk = live
        ? ""
        : made
          ? `<button type="button" class="done" disabled>✓ ${esc(made)}</button>`
          : `<button type="button" data-mkcode="${i}" title="${tr("chat.code.node.title")}">${tr("chat.code.node")}</button>`;
      return `<pre class="ch-code"><span class="ch-code-h"><b>${esc(m[1])}</b><span>${mk}<button type="button" data-copy>${tr("chat.code.copy")}</button></span></span><code>${highlightCode(m[2].replace(/\n$/, ""), m[1])}</code></pre>`;
    })
    .join("");
}

/**
 * 這個分頁的程式碼節點：程式碼 → 節點 id。
 * 「✓ C-02」（已建立成程式碼節點）不存檔，每次顯示時對照分頁裡有沒有程式碼相同的程式碼節點；
 * 重新打開對話也記得，節點刪掉或改了程式碼之後就回到「＋ 程式碼節點」。
 */
function codeNodesByCode(): Map<string, string> {
  const v = view();
  if (!v.byCode) {
    v.byCode = new Map();
    for (const n of v.nodes) if (n.type === "code") v.byCode.set(codeKey(parseCode(n.body).code), n.id);
  }
  return v.byCode;
}

/**
 * 重畫訊息時共用的節點資料：同一次重畫只向編輯器拿一次（每則訊息各拿一次的話，
 * 幾百則的對話 × 幾千個節點的分頁要卡好幾十秒）。同步的重畫結束後就丟掉，下次重拿最新的。
 */
let viewCache: { nodes: QaContext["nodes"]; index?: Map<string, string>; byCode?: Map<string, string> } | null = null;
function view() {
  if (!viewCache) {
    viewCache = { nodes: hooks.context().nodes };
    queueMicrotask(() => (viewCache = null));
  }
  return viewCache;
}
const nodeIndex = () => {
  const v = view();
  return (v.index ??= labelIndex(v.nodes));
};

const madeLabel = (byCode: Map<string, string> | null, code: string) => {
  const id = byCode?.get(codeKey(code));
  return id ? hooks.nodeInfo(id)?.label : undefined;
};

/**
 * 重新叫出一則回答長出的草稿（不小心捨棄時）。已經在知識庫裡（同標題）的節點、還在草稿裡的、
 * 已經有的關聯與內文都略過；連到已加入的節點時改連到那個節點。
 */
function restoreDrafts(evs: StreamEvent[]) {
  const cx = hooks.context();
  const v = currentDrafts();
  const ids = new Set(cx.nodes.map((n) => n.id));
  const titleOf = new Map(cx.nodes.map((n) => [n.id, n.title]));
  const byTitle = new Map(cx.nodes.map((n) => [normKey(n.title), n.id]));
  const pending = new Set(v.nodes.map((n) => n.key));
  const pairs = new Set(v.links.flatMap((l) => [`${l.a}\u0001${l.b}`, `${l.b}\u0001${l.a}`]));
  /** 草稿 key → 已經加入的節點 */
  const added = new Map<string, string>();
  const fresh = new Set<string>();
  const fix = (r: Ref): Ref | null => {
    if (r.kind === "node") return ids.has(r.id) ? r : null;
    const id = added.get(r.key);
    if (id) return { kind: "node", id };
    return pending.has(r.key) || fresh.has(r.key) ? r : null;
  };
  const out: StreamEvent[] = [];
  for (const e of evs) {
    if (e.type === "node") {
      const id = byTitle.get(normKey(e.node.title));
      if (id) added.set(e.node.key, id);
      else if (!pending.has(e.node.key) && !fresh.has(e.node.key)) {
        fresh.add(e.node.key);
        out.push({ type: "node", node: { ...e.node, basis: e.node.basis.filter((x) => ids.has(x)) } });
      }
    } else if (e.type === "link") {
      const a = fix(e.link.a);
      const b = fix(e.link.b);
      if (!a || !b) continue;
      if (a.kind === "node" && b.kind === "node") {
        if (a.id === b.id || cx.linked(a.id, b.id) || pairs.has(`${titleOf.get(a.id)}\u0001${titleOf.get(b.id)}`)) continue;
        pairs.add(`${titleOf.get(a.id)}\u0001${titleOf.get(b.id)}`).add(`${titleOf.get(b.id)}\u0001${titleOf.get(a.id)}`);
      } else if (!(a.kind === "draft" && fresh.has(a.key)) && !(b.kind === "draft" && fresh.has(b.key))) continue; // 兩端的草稿都還在：這條也還在
      out.push({ type: "link", link: { ...e.link, a, b } });
    } else if (e.type === "body") {
      const cur = cx.nodes.find((n) => n.id === e.id);
      if (!cur || cur.body.includes(e.text) || v.bodies.some((b) => b.id === e.id && b.text.includes(e.text))) continue;
      out.push(e);
    }
  }
  if (!out.length) return toast(tr("chat.grown.none"));
  for (const e of out) hooks.draftAdd(e);
  renderDrafts();
  const n = out.filter((e) => e.type === "node").length;
  toast(tr("chat.grown.back", { nodes: n, links: out.filter((e) => e.type === "link").length, bodies: out.filter((e) => e.type === "body").length }));
}

/** 短字串雜湊（程式碼草稿的 key 用） */
const hash = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = (h * 33) ^ s.charCodeAt(i);
  return (h >>> 0).toString(36);
};

/**
 * 編寫代碼情境＋邊聊邊建圖：回答裡的每個程式碼區塊變成程式碼節點的草稿（標題用區塊前一句話），
 * 連到回答引用的筆記（最多 3 則）。只有一行的區塊（例如安裝指令）、分頁裡已經有相同程式碼的、已經是草稿的都略過。
 */
function codeDrafts(content: string, cx: QaContext): StreamEvent[] {
  const made = codeNodesByCode();
  const drafting = new Set(hooks.drafts().map((d) => d.key));
  const cited = idsIn(splitCites(content), labelIndex(cx.nodes)).slice(0, 3);
  const out: StreamEvent[] = [];
  for (const b of codeBlocks(tidy(content))) {
    const code = codeKey(b.code);
    const key = `code-${hash(code)}`;
    if (code.trim().split("\n").filter((l) => l.trim()).length < 2 || made.has(code) || drafting.has(key)) continue;
    drafting.add(key);
    const title = suggestCodeTitle(b.before, b.code) || tr("chat.code.node.default", { lang: b.lang || "code" });
    out.push({ type: "node", node: { key, title, body: codeBody(b.lang, b.code), basis: cited, type: "code" } });
    for (const id of cited) out.push({ type: "link", link: { a: { kind: "draft", key }, b: { kind: "node", id }, why: "" } });
  }
  return out;
}

/** 把回答中第 k 個程式碼區塊建立成程式碼節點：先讓使用者確認標題，連到這則回答引用的筆記 */
async function makeCodeNode(turn: Turn, k: number) {
  const b = codeBlocks(tidy(turn.content))[k];
  if (!b) return;
  const title = await askText({
    title: tr("chat.code.node.askTitle"),
    msg: tr("chat.code.node.ask"),
    ok: tr("chat.code.node.ok"),
    value: suggestCodeTitle(b.before, b.code) || tr("chat.code.node.default", { lang: b.lang || "code" }),
    max: 60,
  });
  if (title === null) return;
  const links = idsIn(splitCites(turn.content), labelIndex(hooks.context().nodes));
  const made = await hooks.addCodeNode({ title: title || tr("chat.code.node.default", { lang: b.lang || "code" }), body: codeBody(b.lang, b.code), links });
  if (made) render();
}

/** 程式碼區塊以外的文字：Markdown（淨化過），[N-05] 換成節點標籤 */
function plainHtml(text: string): string {
  const index = nodeIndex();
  const s = text.replace(/^\n+|\n+$/g, "");
  if (!s.trim()) return "";
  const html = mdHtml(splitCites(s), {
    re: citeRe(),
    html: (m) => {
      const id = index.get(labelOf(m[1], m[2]));
      return id ? chip(id) : null;
    },
  });
  return `<div class="md">${html}</div>`;
}

const seqAttr = (t: Turn) => (t.seq != null ? ` data-seq="${t.seq}"` : "");

function turnHtml(t: Turn, live: boolean, last = false): string {
  if (t.role === "user") {
    const files = t.files?.length ? `<div class="ch-files">${t.files.map((f) => fileChip(f)).join("")}</div>` : "";
    return `<div class="ch-msg me"${seqAttr(t)}>${files}${esc(t.content).replace(/\n/g, "<br>")}</div>`;
  }
  const g = t.grown;
  const label = g ? [g.nodes ? tr("chat.grown.nodes", { n: g.nodes }) : "", g.links ? tr("chat.grown.links", { n: g.links }) : "", g.bodies ? tr("chat.grown.bodies", { n: g.bodies }) : ""].filter(Boolean).join(tr("common.listSep")) : "";
  // 草稿模式長出來的：可以點一下重新叫出草稿（直接寫入的已經在知識庫裡）
  const grown = !label
    ? ""
    : t.events?.length && !live
      ? `<button type="button" class="ch-grown re" data-regrow title="${tr("chat.grown.again")}">🌱 ${label}</button>`
      : `<div class="ch-grown">🌱 ${label}</div>`;
  return (
    `<div class="ch-msg ai"${seqAttr(t)}>${textHtml(t, live)}${live ? '<span class="qa-caret">▍</span>' : ""}` +
    (t.stopped ? `<div class="ch-note">${tr("common.stopped")}</div>` : "") +
    (t.extracting ? `<div class="ch-note">${tr("chat.extracting")}</div>` : "") +
    (t.error ? `<div class="imp-err">✘ ${esc(t.error)}</div>` : "") +
    grown +
    (t.kb && !live ? kbSourcesHtml(t.kbUsed ?? [], t.kb) : "") +
    (last && !live ? `<div class="ch-acts"><button type="button" class="ch-regen" data-regen title="${tr("chat.regen")}">↻</button></div>` : "") +
    "</div>"
  );
}

function render() {
  const log = $("chatLog");
  // 沒設定 AI 時「送出」按不下去（提示裡有前往設定的按鈕）
  $<HTMLButtonElement>("chatSend").disabled = !aiReady() && !streaming;
  if (!aiReady()) {
    log.innerHTML = notReadyHtml();
    return;
  }
  if (!turns.length) {
    log.innerHTML =
      `<div class="qa-hint">${tr("chat.hint")}` +
      `<br><small>${tr("chat.hint.focus")} ${esc(activeLabel())}</small></div>`;
    return;
  }
  log.innerHTML = turns.map((t, i) => turnHtml(t, !!streaming && i === turns.length - 1, i === turns.length - 1)).join("");
  log.scrollTop = log.scrollHeight;
}

/** 串流中只重畫最後一則 */
function renderLast() {
  const log = $("chatLog");
  const el = log.lastElementChild;
  const t = turns[turns.length - 1];
  if (!el || !t) return render();
  const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  el.outerHTML = turnHtml(t, !!streaming, true);
  if (stick) log.scrollTop = log.scrollHeight;
}

function setSendButton(stop: boolean) {
  const b = $("chatSend");
  b.textContent = tr(stop ? "common.stop" : "chat.send");
  b.classList.toggle("stop", stop);
}

/**
 * 激活模式：有激活的節點時，輸入框上方多一列「⚡ 使用激活模式　層數 [1] 層　✕」。
 * 層數 0 只看激活的節點、1～2 再延伸相連的節點（和問答相同）；取消勾選就依話題挑選。
 * 不存檔；激活全部清掉之後回到預設（勾選、1 層）。
 */
const focusMode = { on: true, hops: 1 as 0 | 1 | 2 };

function activeIds(cx: QaContext): string[] {
  const ids = new Set(cx.nodes.map((n) => n.id));
  return editorState.get().active.filter((id) => ids.has(id));
}

const useFocus = (active: string[]) => focusMode.on && active.length > 0;

function focusHtml(n: number): string {
  if (!n) return "";
  const k = `<button type="button" class="sc-k fc-k" title="${tr("chat.focus.hops.title")}">${focusMode.hops}</button>`;
  return (
    `<label class="fc-on${focusMode.on ? "" : " off"}" title="${tr("chat.focus.title")}"><input type="checkbox" class="fc-check"${focusMode.on ? " checked" : ""}>${tr("chat.focus", { n })}</label>` +
    `<span class="fc-hops${focusMode.on ? "" : " off"}">${tr("chat.focus.hops", { k })}</span>` +
    `<button type="button" class="fc-x" title="${tr("qa.clearActive")}">✕</button>`
  );
}

/**
 * 這一輪要給模型看的筆記：激活模式時聚焦在激活節點（延伸 0～2 層），否則依話題挑選。
 * skip：拿掉使用者在參考清單選了不參考的（false 時全部列出，給參考清單用）
 */
function notesFor(message: string, cx: QaContext, skip = true): QaNode[] {
  return skip ? pickNotes(message, cx).filter((c) => !skipped.has(c.node.id)) : pickNotes(message, cx);
}

function pickNotes(message: string, cx: QaContext): QaNode[] {
  const active = activeIds(cx);
  if (useFocus(active)) {
    const s = scopeContext(message, active, cx.nodes, cx.relations, focusMode.hops);
    return s.nodes.map((n) => ({ node: n, cites: [], depth: s.depth.get(n.id) }));
  }
  // 追問（例如「那它的影響呢？」）時把上一個問題也算進話題
  const prev = [...turns].reverse().find((t) => t.role === "user")?.content ?? "";
  return retrieve(`${prev}\n${message}`, cx.nodes, cx.relations).map((n) => ({ node: n, cites: [] }));
}

async function send() {
  if (streaming) return stop();
  const input = $<HTMLTextAreaElement>("chatInput");
  // 只附檔案、沒有打字時，請 AI 先看看檔案
  const message = input.value.trim() || (pending.length ? tr("chat.file.only") : "");
  if (!message || !aiReady()) return;
  input.value = "";
  const files = pending;
  pending = [];
  renderAttach();
  await converse(message, undefined, files);
}

/** 重新回答最後一個問題：舊的回答拿掉（紀錄也刪掉），依方式重新請 AI 回答 */
async function regenerate(kind: Regen) {
  if (streaming || !aiReady()) return;
  const old = turns[turns.length - 1];
  const q = turns[turns.length - 2];
  if (old?.role !== "assistant" || q?.role !== "user") return;
  turns.pop();
  unsave(old);
  await converse(q.content, { kind, previous: old.content });
}

const toHistory = (list: Turn[]): ChatTurn[] => list.filter((t) => !t.error && t.content).map((t) => ({ role: t.role, content: t.content }));

/**
 * 送出一輪對話。regen 沒給：message 是新的訊息；給了：重新回答最後一個問題 message（它已經在 turns 最後），
 * 「再次回答」重問一次；「更精簡／更詳細」把上一個回答放進歷史，再要求模型改寫。
 */
async function converse(message: string, regen?: { kind: Regen; previous: string }, files: Attached[] = []) {
  const build = $<HTMLInputElement>("chatBuild").checked;
  const rewrite = regen && regen.kind !== "again" ? regen.kind : null;
  const history = !regen
    ? toHistory(turns)
    : rewrite
      ? [...toHistory(turns), { role: "assistant" as const, content: regen.previous }]
      : toHistory(turns.slice(0, -1));
  if (!regen) {
    const user: Turn = { role: "user", content: message, files: files.length ? files : undefined };
    turns.push(user);
    save(user, message);
  }
  // 直接寫入：不經草稿，回答時就寫進知識庫
  const live = build && settings.get().chatDirect ? hooks.liveStart(tr("hist.live")) : null;
  const reply: Turn = { role: "assistant", content: "", grown: { nodes: 0, links: 0, bodies: 0 }, direct: !!live };
  turns.push(reply);
  const id = crypto.randomUUID();
  streaming = id;
  setSendButton(true);
  render();
  // 等附檔與文件節點的檔案讀完，再組提示詞
  const unread = await hooks.context().loadFiles();
  if (unread.length) toast(tr("chat.file.nodeFail", { list: unread.join(tr("common.listSep")) }));
  await Promise.all(allFiles().map((a) => a.loading));
  const cx = hooks.context();
  const notes = notesFor(message, cx);
  const pf = filesFor(notes, cx);
  let images = pf.images;
  if (images.length && !(await hasVision().catch(() => false))) {
    images = [];
    toast(tr("chat.file.noVision"));
  }
  // 個人知識庫：追問時把上一個問題也算進話題
  const prev = [...turns].reverse().find((t) => t.role === "user" && t.content !== message)?.content ?? "";
  const kb = await kbFor("chat", `${prev}\n${message}`);
  if (kb.length) reply.kb = kb;
  const drafting = hooks.drafts();
  const messages = buildChatPrompt({
    history,
    message: rewrite ? regenRequest(rewrite) : message,
    notes,
    relations: cx.relations,
    build,
    drafts: drafting.map((d) => d.title),
    mode: settings.get().chatMode,
    level: settings.get().buildLevel,
    files: pf.files,
    images,
    kb: kbPromptBlock(kb),
    ctx: activeConfig().ctx,
    problem: settings.get().chatMode === "problem" ? { nodes: cx.nodes, relations: cx.relations } : undefined,
  });
  const fileIds = new Set(cx.nodes.filter(isSealedNode).map((n) => n.id));
  const parser = new GraphStreamParser({ nodes: cx.nodes.map((n) => ({ id: n.id, type: n.type, seq: n.seq, title: n.title })), linked: cx.linked, drafts: drafting });
  let frame = 0;
  const handle = (evs: StreamEvent[]) => {
    for (const e of evs) {
      if (e.type === "text") reply.content += e.text;
      else if (e.type === "path") continue;
      // 文件節點的內容不能編輯
      else if (e.type === "body" && fileIds.has(e.id)) continue;
      else if (build) {
        if (live) live.apply(e);
        else {
          hooks.draftAdd(e);
          (reply.events ??= []).push(e);
        }
        if (e.type === "node") reply.grown!.nodes++;
        else if (e.type === "link") reply.grown!.links++;
        else if (e.type === "body") reply.grown!.bodies++;
      }
    }
    if (!live && evs.some((e) => e.type !== "text")) renderDrafts();
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (streaming) renderLast();
        // 直接寫入：節點寫進去之後索引跟著更新
        if (live) renderDrafts();
      });
  };
  try {
    // 讀檔期間使用者按了停止
    if (stopFor === id) throw new Error("Aborted");
    await chatStream(messages, (piece) => handle(parser.feed(piece)), { requestId: id, feature: "chat" });
  } catch (e) {
    if (isAborted(e)) reply.stopped = true;
    else reply.error = (e as Error).message;
  } finally {
    streaming = null;
    setSendButton(false);
  }
  handle(parser.end());
  // 編寫代碼情境：回答裡的程式碼區塊長成程式碼節點（草稿或直接寫入）
  if (build && settings.get().chatMode === "code" && !reply.error) handle(codeDrafts(reply.content, cx));
  reply.content = tidy(reply.content);
  // [K1] 換成看得懂的出處再存：紀錄裡不留段落編號（下次打開時對不回去）
  if (kb.length) {
    reply.kbUsed = kbCited(reply.content, kb);
    reply.content = kbInline(reply.content, kb);
  }
  if (!reply.error) save(reply, message);
  if (build && wantsExtract() && !reply.error && !reply.stopped && reply.content.trim()) {
    await extractTerms(reply, id, (evs) => handle(evs.filter((e) => e.type !== "text")));
  }
  render();
  scheduleScope();
  // 回答引用的筆記在圖上亮起來
  const used = idsIn(splitCites(reply.content), labelIndex(cx.nodes));
  hooks.highlight(used.length ? { nodes: new Set(used), path: [], why: [], focus: null } : null);
  if (live) {
    const c = await live.finish();
    renderDrafts();
    // 寫進去的程式碼節點：程式碼區塊換成「✓ C-01」
    render();
    if (c.nodes || c.links || c.bodies || c.status) toast(tr("chat.direct.done", { nodes: c.nodes, links: c.links, status: c.status }));
  }
}

/**
 * 建圖強度「積極」：回答完再請 AI 從回答補抽專有名詞，變成草稿。
 * 結果轉成標記行交給同一個解析器，所以和邊答邊建圖一樣會略過已有的筆記與草稿。期間可以按停止。
 */
async function extractTerms(reply: Turn, id: string, handle: (evs: StreamEvent[]) => void) {
  streaming = id;
  setSendButton(true);
  reply.extracting = true;
  render();
  try {
    if (stopFor === id) throw new Error("Aborted");
    handle(await extractEvents(reply.content, hooks.context(), hooks.drafts(), id));
  } catch (e) {
    if (!isAborted(e)) toast(tr("chat.extract.fail", { err: (e as Error).message }));
  } finally {
    reply.extracting = false;
    streaming = null;
    setSendButton(false);
  }
}

/** 建圖強度鈕 */
const renderLevel = () => renderLevelButton($("chatLevel"), $<HTMLInputElement>("chatBuild").checked);

/** 情境鈕：顯示目前的情境 */
function renderMode() {
  const m = CHAT_MODES.find((x) => x.id === settings.get().chatMode) ?? CHAT_MODES[2];
  const b = $("chatMode");
  b.innerHTML = `<i>${m.icon}</i>${esc(tr(m.label))}<small>▾</small>`;
  b.title = tr("chat.mode.title", { mode: tr(m.label) });
}

function openModeMenu() {
  const cur = settings.get().chatMode;
  openPopMenu(
    $("chatMode"),
    [
      { sep: tr("chat.mode.head") },
      ...CHAT_MODES.map((m) => ({ icon: m.icon, label: tr(m.label), hint: m.id === cur ? "✓" : undefined, run: () => settings.set({ chatMode: m.id }) })),
    ],
    "up",
  );
}

export function initChat(h: ChatHooks): void {
  hooks = h;
  const input = $<HTMLTextAreaElement>("chatInput");
  $("chatSend").addEventListener("click", () => void send());
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void send();
    } else if (e.key === "Escape") {
      if (chatRefsOpen()) closeChatRefs();
      else closeChat();
    }
  });
  // 參考範圍：N 列出參考的筆記；個人知識庫的勾選與段數
  $("chatScope").addEventListener("click", (e) => {
    const n = (e.target as HTMLElement).closest<HTMLElement>(".sc-n");
    if (n) {
      toggleChatRefs(n, refRows, refLinks, {
        set: (ids, off) => {
          for (const id of ids) {
            if (off) skipped.add(id);
            else skipped.delete(id);
          }
          renderScope();
        },
        all: (off) => {
          for (const r of refRows) {
            if (off) skipped.add(r.id);
            else skipped.delete(r.id);
          }
          renderScope();
        },
      });
    }
  });
  bindKbScope($("chatKb"), "chat", renderScope);
  $("chatFocus").addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const k = t.closest<HTMLElement>(".fc-k");
    if (k)
      editInlineNumber(k, {
        min: 0,
        max: 2,
        value: focusMode.hops,
        save: (v) => (focusMode.hops = v as 0 | 1 | 2),
        done: renderScope,
      });
    else if (t.closest(".fc-x")) hooks.clearActive();
  });
  $("chatFocus").addEventListener("change", (e) => {
    const el = e.target as HTMLInputElement;
    if (!el.classList.contains("fc-check")) return;
    focusMode.on = el.checked;
    renderScope();
  });
  $("chatClose").addEventListener("click", closeChat);
  $("chatDlg").addEventListener("mousedown", (e) => {
    if (e.target === $("chatDlg")) closeChat();
  });
  $("chatNew").addEventListener("click", () => {
    startNew();
    input.focus();
  });
  initChatHistory({
    tabId: () => hooks.tabId(),
    current: () => chatId,
    open: (id) => void openSaved(id),
    deleted: (id) => {
      if (id === chatId) startNew();
    },
    organize: (id) => hooks.organize(id),
  });
  // 直接寫入：記在設定裡，下次打開一樣
  const direct = $<HTMLInputElement>("chatAuto");
  direct.checked = settings.get().chatDirect;
  $("chatDlg").classList.toggle("direct", direct.checked);
  direct.addEventListener("change", () => {
    settings.set({ chatDirect: direct.checked });
    $("chatDlg").classList.toggle("direct", direct.checked);
  });
  $("chatBuild").addEventListener("change", () => {
    $("chatAutoBox").classList.toggle("off", !$<HTMLInputElement>("chatBuild").checked);
    renderLevel();
  });
  $("chatMode").addEventListener("click", () => openModeMenu());
  $("chatLevel").addEventListener("click", () => openLevelMenu($("chatLevel"), $<HTMLInputElement>("chatBuild")));
  renderMode();
  renderLevel();
  settings.subscribe(() => {
    renderMode();
    renderLevel();
    scheduleScope();
  });
  onAiReadyChange(() => {
    if (!streaming) render();
  });
  $("chatAttach").addEventListener("click", () => void pickFile());
  $("chatFiles").addEventListener("click", (e) => {
    const b = (e.target as Element).closest<HTMLElement>("[data-unattach]");
    if (!b) return;
    pending.splice(Number(b.dataset.unattach), 1);
    renderAttach();
  });
  input.addEventListener("input", scheduleScope);
  $("chatBuild").addEventListener("change", scheduleScope);
  // 激活全部清掉之後，激活模式回到預設
  editorState.subscribe((st) => {
    if (!st.active.length) Object.assign(focusMode, { on: true, hops: 1 });
    scheduleScope();
  });
  onLangChange(renderMode);
  $("chatLog").addEventListener("click", (e) => {
    const el = e.target as Element;
    if (kbSourceClick(el)) return;
    const regen = el.closest<HTMLElement>("[data-regen]");
    if (regen) {
      openPopMenu(regen, [
        { icon: "↻", label: tr("chat.regen.again"), run: () => void regenerate("again") },
        { icon: "−", label: tr("chat.regen.shorter"), run: () => void regenerate("shorter") },
        { icon: "＋", label: tr("chat.regen.longer"), run: () => void regenerate("longer") },
      ]);
      return;
    }
    const regrow = el.closest<HTMLElement>("[data-regrow]");
    if (regrow) {
      const turn = turns[[...$("chatLog").children].indexOf(regrow.closest(".ch-msg") as Element)];
      if (turn?.events) restoreDrafts(turn.events);
      return;
    }
    const mk = el.closest<HTMLElement>("[data-mkcode]");
    if (mk) {
      const msg = mk.closest(".ch-msg");
      const turn = turns[[...$("chatLog").children].indexOf(msg as Element)];
      if (turn?.role === "assistant") void makeCodeNode(turn, Number(mk.dataset.mkcode));
      return;
    }
    const copy = el.closest<HTMLElement>("[data-copy]");
    if (copy) {
      const code = copy.closest("pre")?.querySelector("code")?.textContent ?? "";
      void navigator.clipboard.writeText(code).then(() => toast(tr("chat.code.copied")));
      return;
    }
    // 點引用的筆記：關掉對話頁，在圖上選取那個節點
    const ref = el.closest<HTMLElement>(".nref");
    if (ref?.dataset.id) {
      closeChat();
      hooks.pick(ref.dataset.id);
    }
  });
}

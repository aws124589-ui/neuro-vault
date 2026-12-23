/**
 * 筆記模式：以一則筆記為主角的整頁畫面。
 * 左邊是目錄（這個分頁的節點，可以收合），中間是一張 A4 書頁（Markdown 排版，可以切換成編輯），
 * 右邊上方是書僮（ui/tutor.ts），下方是功能鍵（KEYS 清單登記，新增一個只加一筆）。
 * 在書頁上反白文字會跳出小工具列（SEL_ACTIONS 清單登記）：問書僮、加上螢光筆，或拿掉已經有的標記。
 * 只負責畫面；修改都透過 hooks 交給編輯器（和側面板同一套，可以復原）。
 */
import { codeView } from "./code-hl";
import { NODE_COLORS, col, nodeColor } from "../canvas/colors";
import { nodeLabel } from "../core/node-label";
import { isChatNode, isCodeNode, isFileNode, isSealedNode } from "../data/types";
import { type Edges, addHighlight, countIn, removeHighlight } from "../core/highlight";
import type { GNode } from "../graph/model";
import { findMentions, mentionedBy } from "../graph/mentions";
import { settings } from "../state/settings";
import { isLight } from "../theme/apply";
import type { CiteView, DocView } from "./node-panel";
import { orderNodes } from "./index-list";
import { type TreeEdge, buildTree } from "../app/draft-tree";
import { makeResizable } from "./dlg-resize";
import { noteHtml } from "./note-body";
import { askTutor, showTutor } from "./tutor";
import { aiOff } from "../ai/client";
import { $ } from "./dom";
import { toast } from "./toast";
import { sfx } from "./sound";
import { type Key, onLangChange, t } from "../i18n";

export interface NoteHooks {
  nodes(): GNode[];
  node(id: string): GNode | undefined;
  /** 和這個節點有連結的節點 id */
  linked(id: string): string[];
  /** 分頁裡的關係（索引檢視排上下層用；a → b，rel 是關係類型） */
  relations(): TreeEdge[];
  tabName(): string;
  /** 圖上也選取這個節點（離開筆記模式後停在它上面） */
  select(id: string): void;
  setTitle(id: string, v: string): void;
  setBody(id: string, v: string): void;
  /** 整段換掉內文，自己算一個復原點（螢光筆） */
  rewriteBody(id: string, v: string, what: string): void;
  setColor(id: string, v: string): void;
  /** 刪除（有內文時先確認，可以復原） */
  remove(id: string): Promise<void>;
  docsOf(id: string): DocView[];
  openDoc(attachmentId: string): void;
  citesOf(id: string): CiteView[];
  openCite(citeId: string): void;
  chatOf(id: string): string | null;
  openChatNode(id: string): void;
  /** 離開筆記模式後，從這個節點開始連結 */
  linkFrom(id: string): void;
  /** 離開筆記模式後，在圖上選取並飛到這個節點 */
  showOnGraph(id: string): void;
  /** 編輯完：把還沒寫回的修改存好 */
  flush(): Promise<void>;
}

/** 功能鍵：on 是「按下去的狀態」（例如編輯中），show 決定這個節點要不要顯示 */
interface NoteKey {
  id: string;
  icon: string;
  label: Key;
  title?: Key;
  danger?: boolean;
  show?: (n: GNode) => boolean;
  on?: (n: GNode) => boolean;
  disabled?: (n: GNode) => boolean;
  run(n: GNode): void;
}

let hooks: NoteHooks;
let curId: string | null = null;
let editing = false;
/** 「返回」用的瀏覽紀錄（不含目前這則） */
const trail: string[] = [];
const TRAIL_MAX = 50;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const pad2 = (n: number) => String(n).padStart(2, "0");
const fmtDate = (ts: number) => {
  const d = new Date(ts);
  return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`;
};
const editable = (n: GNode) => !isSealedNode(n.data);

const KEYS: NoteKey[] = [
  {
    id: "edit",
    icon: "✎",
    label: "note.key.edit",
    title: "note.key.edit.title",
    show: editable,
    on: () => editing,
    run: () => setEditing(!editing),
  },
  { id: "prev", icon: "◀", label: "note.key.prev", disabled: (n) => !step(n, -1), run: (n) => go(step(n, -1)) },
  { id: "next", icon: "▶", label: "note.key.next", disabled: (n) => !step(n, 1), run: (n) => go(step(n, 1)) },
  { id: "back", icon: "↩", label: "note.key.back", title: "note.key.back.title", disabled: () => !trail.length, run: () => back() },
  { id: "copy", icon: "⧉", label: "note.key.copy", show: editable, run: (n) => void copyBody(n) },
  { id: "link", icon: "⌁", label: "note.key.link", title: "note.key.link.title", run: (n) => leave(() => hooks.linkFrom(n.data.id)) },
  { id: "graph", icon: "◎", label: "note.key.graph", title: "note.key.graph.title", run: (n) => leave(() => hooks.showOnGraph(n.data.id)) },
  { id: "delete", icon: "✕", label: "note.key.delete", danger: true, run: (n) => void remove(n) },
  { id: "close", icon: "⟵", label: "note.key.close", title: "note.key.close.title", run: () => closeNote() },
];

/** 反白後的對象：text 是反白的一段字，mark 是已經有的螢光筆；nth 是同樣的字在書頁上是第幾個 */
type SelTarget = { kind: "text" | "mark"; text: string; nth: number; edges?: Edges };

/** 反白後小工具列上的動作 */
interface SelAction {
  id: string;
  icon: string;
  label: Key;
  /** 對哪幾種對象顯示 */
  on: SelTarget["kind"][];
  /** 要能標記的節點才顯示（程式碼、文件、對話節點不用 Markdown） */
  mark?: boolean;
  /** 用到 AI：關閉 AI 時不顯示 */
  ai?: boolean;
  run(n: GNode, s: SelTarget): void;
}

const SEL_ACTIONS: SelAction[] = [
  { id: "ask", icon: "💬", label: "note.sel.ask", on: ["text", "mark"], ai: true, run: (_n, s) => askTutor(s.text) },
  { id: "mark", icon: "🖍", label: "note.sel.mark", on: ["text"], mark: true, run: (n, s) => rewrite(n, addHighlight(n.data.body, s.text, s.nth, s.edges)) },
  { id: "unmark", icon: "⌫", label: "note.sel.unmark", on: ["mark"], mark: true, run: (n, s) => rewrite(n, removeHighlight(n.data.body, s.text, s.nth)) },
];

let selTarget: SelTarget | null = null;

export const noteOpen = () => $("noteDlg").classList.contains("show");

/** 打開筆記模式；id 不在目前分頁時不打開 */
export function openNote(id: string): void {
  if (!hooks.node(id)) return;
  trail.length = 0;
  curId = id;
  editing = false;
  $("noteDlg").classList.add("show");
  hooks.select(id);
  render(true);
}

/** silent：切換分頁、鎖定時直接關掉，不存檔（呼叫端會處理） */
export function closeNote(silent = false): void {
  if (!noteOpen()) return;
  hideSelBar();
  showTutor(null);
  $("noteDlg").classList.remove("show");
  const was = editing;
  editing = false;
  if (!silent && was) void hooks.flush();
  if (!silent && curId && hooks.node(curId)) hooks.select(curId);
  curId = null;
  trail.length = 0;
}

/** 資料改變（復原、刪除、其他地方改了內容）後重畫；目前這則不見了就回到上一則或前後一則 */
export function refreshNote(): void {
  if (!noteOpen()) return;
  if (document.body.classList.contains("tab-locked")) return closeNote(true);
  if (!curId || !hooks.node(curId)) {
    while (trail.length && !hooks.node(trail[trail.length - 1])) trail.pop();
    const next = trail.pop() ?? orderNodes(hooks.nodes())[0]?.data.id;
    if (!next) return closeNote(true);
    curId = next;
    editing = false;
    hooks.select(next);
  }
  // 正在打字時不重畫書頁（游標會跳掉），只更新旁邊
  render(!typingInPage());
}

const typingInPage = () => {
  const a = document.activeElement;
  return !!a && (a.id === "nmTitleIn" || a.id === "nmBodyIn");
};

function step(n: GNode, dir: 1 | -1): string | null {
  const list = orderNodes(hooks.nodes());
  const i = list.findIndex((x) => x.data.id === n.data.id);
  return list[i + dir]?.data.id ?? null;
}

/** 換到另一則（記進瀏覽紀錄） */
function go(id: string | null): void {
  if (!id || id === curId || !hooks.node(id)) return;
  if (editing) void hooks.flush();
  if (curId) {
    trail.push(curId);
    if (trail.length > TRAIL_MAX) trail.shift();
  }
  curId = id;
  editing = false;
  hooks.select(id);
  render(true);
  $("nmScroll").scrollTop = 0;
}

function back(): void {
  while (trail.length) {
    const id = trail.pop()!;
    if (!hooks.node(id)) continue;
    if (editing) void hooks.flush();
    curId = id;
    editing = false;
    hooks.select(id);
    render(true);
    $("nmScroll").scrollTop = 0;
    return;
  }
}

function setEditing(on: boolean): void {
  const n = curId ? hooks.node(curId) : undefined;
  if (!n || (on && !editable(n))) return;
  if (editing && !on) void hooks.flush();
  editing = on;
  render(true);
  if (on) setTimeout(() => document.getElementById("nmBodyIn")?.focus(), 30);
}

/** 先關掉筆記模式，再做圖上的事 */
function leave(then: () => void): void {
  closeNote();
  then();
}

async function copyBody(n: GNode): Promise<void> {
  const text = n.data.body;
  if (!text.trim()) return toast(t("panel.copy.none"));
  try {
    await navigator.clipboard.writeText(text);
    toast(t("panel.copy.done", { n: text.length }));
    sfx("copy");
  } catch {
    toast(t("common.copyFail"));
  }
}

async function remove(n: GNode): Promise<void> {
  if (editing) await hooks.flush();
  // 刪掉後停在下一則（沒有時前一則）；取消刪除時不動
  const after = step(n, 1) ?? step(n, -1);
  await hooks.remove(n.data.id);
  if (hooks.node(n.data.id)) return;
  curId = after;
  editing = false;
  if (!after) return closeNote(true);
  hooks.select(after);
  render(true);
}

// ---- 畫面 ----

function render(page: boolean): void {
  const n = curId ? hooks.node(curId) : undefined;
  if (!n) return;
  if (page) hideSelBar();
  $("nmTab").textContent = hooks.tabName();
  renderIndex();
  if (page) renderPage(n);
  else renderFoot(n);
  renderSide(n);
  showTutor(n.data.id);
}

/** 索引檢視收合起來的節點（不存檔） */
const folded = new Set<string>();

/**
 * 左邊：目錄（照索引的排序一列一列）或索引（依關係排成資料夾式的樹，和對話的草稿索引同一套線段，可以收合）。
 * 標題旁的按鈕顯示另一種檢視的名稱，點一下切換。
 */
function renderIndex(): void {
  const s = settings.get();
  $("noteDlg").classList.toggle("idx-off", !s.noteIdx);
  if (!s.noteIdx) return;
  $("nmIdxName").textContent = t(s.noteTree ? "note.tree" : "note.idx");
  $("nmIdxView").textContent = t(s.noteTree ? "note.idx" : "note.tree");
  const light = isLight();
  const list = orderNodes(hooks.nodes());
  // hid：收起來的分枝藏了幾項（標題後面顯示 +N）
  const cells = (x: GNode, hid = 0) =>
    `<span class="dot" style="background:${col(nodeColor(x.data), light)}"></span>` +
    `<span class="tt">${esc(x.data.title || t("common.untitled"))}</span>${hid ? `<small class="dt-hid">+${hid}</small>` : ""}<span class="id">${nodeLabel(x.data)}</span>`;
  $("nmIdx").innerHTML = s.noteTree
    ? treeHtml(list, cells)
    : list.map((x) => `<div class="nm-irow${x.data.id === curId ? " sel" : ""}" data-id="${x.data.id}">${cells(x)}</div>`).join("");
  $("nmIdx").querySelector(".nm-irow.sel")?.scrollIntoView({ block: "nearest" });
}

function treeHtml(list: GNode[], cells: (x: GNode, hid?: number) => string): string {
  const byId = new Map(list.map((x) => [x.data.id, x]));
  const rows = buildTree(
    list.map((x) => ({ id: x.data.id, type: x.data.type, isNew: false })),
    hooks.relations(),
  );
  // 正在看的節點如果在收起來的分枝裡，展開它的上層
  const at = rows.findIndex((r) => r.id === curId);
  for (let i = at - 1, d = at >= 0 ? rows[at].depth : 0; i >= 0 && d > 0; i--) {
    if (rows[i].depth < d) {
      folded.delete(rows[i].id);
      d = rows[i].depth;
    }
  }
  let out = "";
  let hide = Infinity;
  rows.forEach((r, i) => {
    if (r.depth > hide) return;
    hide = Infinity;
    let n = 0;
    while (i + 1 + n < rows.length && rows[i + 1 + n].depth > r.depth) n++;
    const kids = n > 0;
    const shut = kids && folded.has(r.id);
    const lines = r.depth ? r.guides.map((g) => `<span class="dt-gl${g ? " on" : ""}"></span>`).join("") + `<span class="dt-gc${r.last ? " last" : ""}"></span>` : "";
    const tog = kids
      ? `<span class="dt-tog${shut ? "" : " open"}" data-tog="${r.id}" title="${t(shut ? "dr.expand" : "dr.collapse")}">${shut ? "▸" : "▾"}</span>`
      : `<span class="dt-tog${r.depth ? " leaf" : ""}"></span>`;
    out += `<div class="nm-irow tree${r.id === curId ? " sel" : ""}" data-id="${r.id}"><span class="dt-gs">${lines}${tog}</span>${cells(byId.get(r.id)!, shut ? n : 0)}</div>`;
    if (shut) hide = r.depth;
  });
  return out;
}

function colorOf(): (id: string) => string | undefined {
  const light = isLight();
  const m = new Map(hooks.nodes().map((x) => [x.data.id, col(nodeColor(x.data), light)]));
  return (id) => m.get(id);
}

const targets = () => hooks.nodes().map((x) => ({ id: x.data.id, title: x.data.title }));

function bodyHtml(n: GNode): string {
  if (isFileNode(n.data)) {
    const d = hooks.docsOf(n.data.id)[0];
    return (
      `<div class="bv-file"><b>📄 ${t("panel.file.head")}</b><span>${t("panel.file.tip")}</span>` +
      (d ? `<a class="dl" data-doc="${d.id}" title="${esc(d.hint)}">${d.icon} ${esc(d.hint || d.label)}</a>` : `<em>${t("panel.file.missing")}</em>`) +
      "</div>"
    );
  }
  if (isChatNode(n.data)) {
    const ok = !!hooks.chatOf(n.data.id);
    return (
      `<div class="bv-file"><b>💬 ${t("panel.chatNode.head")}</b><span>${t("panel.chatNode.tip")}</span>` +
      (ok ? `<a class="dl" data-chatnode="1">📖 ${t("panel.chatNode.open")}</a>` : `<em>${t("panel.chatNode.missing")}</em>`) +
      "</div>"
    );
  }
  if (!n.data.body.trim()) return `<div class="nm-empty">${t("note.body.empty")}</div>`;
  if (isCodeNode(n.data)) {
    return codeView(n.data.body);
  }
  return noteHtml(n.data.body, targets(), n.data.id, colorOf());
}

function renderPage(n: GNode): void {
  const code = isCodeNode(n.data);
  const meta = `<div class="nm-meta"><span class="nm-dot" style="background:${col(nodeColor(n.data), isLight())}"></span>${nodeLabel(n.data)}<span>${fmtDate(n.data.created_at)}</span><span>${t("note.links", { n: n.deg })}</span></div>`;
  const head = editing
    ? `<input id="nmTitleIn" class="nm-title-in" type="text" maxlength="200" value="${esc(n.data.title)}" placeholder="${t("note.title.ph")}">`
    : `<h1 class="nm-title">${esc(n.data.title || t("common.untitled"))}</h1>`;
  const body = editing
    ? `<textarea id="nmBodyIn" class="nm-body-in${code ? " code" : ""}" spellcheck="false" placeholder="${t(code ? "note.body.codePh" : "note.body.ph")}">${esc(n.data.body)}</textarea>` +
      (code ? "" : `<div class="nm-md-tip">${t("note.mdTip")}</div>`)
    : `<div class="nm-body" title="${editable(n) ? t("note.body.dbl") : ""}">${bodyHtml(n)}</div>`;
  const page = $("nmPage");
  page.classList.toggle("editing", editing);
  page.innerHTML = meta + head + body + `<footer id="nmFoot" class="nm-foot"></footer>`;
  renderFoot(n);
}

/** 書頁下方的附註：出處、相關文檔、這則提到誰、誰提到這則、相連的節點 */
function renderFoot(n: GNode): void {
  const foot = document.getElementById("nmFoot");
  if (!foot) return;
  const color = colorOf();
  const chip = (id: string) => {
    const x = hooks.node(id);
    return x ? `<a class="nref chip" data-id="${id}" style="--c:${color(id)}">${esc(x.data.title || nodeLabel(x.data))}</a>` : "";
  };
  const sec = (label: Key, inner: string) => (inner ? `<div class="nm-sec"><div class="nm-sec-h">${t(label)}</div><div class="nm-sec-b">${inner}</div></div>` : "");
  const cites = hooks
    .citesOf(n.data.id)
    .map(
      (c) =>
        `<div class="doc"><span class="di">${c.icon}</span><a class="dl" data-cite="${c.id}" title="${t("panel.cite.open")}">${esc(c.title)}${c.loc ? ` <em>${esc(c.loc)}</em>` : ""}</a>` +
        (c.byAi ? `<span class="cite-ai" title="${t("panel.cite.ai")}">AI</span>` : "") +
        (c.quote ? `<div class="cite-quote" data-cite="${c.id}">${t("common.quote", { s: esc(c.quote) })}</div>` : "") +
        "</div>",
    )
    .join("");
  // 文件節點的檔案已經在書頁上，不再列一次
  const docs = isFileNode(n.data)
    ? ""
    : hooks
        .docsOf(n.data.id)
        .map((d) => `<div class="doc"><span class="di">${d.icon}</span><a class="dl" data-doc="${d.id}" title="${esc(d.hint)}">${esc(d.label)}${d.loc ? ` <em>${esc(d.loc)}</em>` : ""}</a></div>`)
        .join("");
  const nodes = hooks.nodes();
  const body = editing ? ((document.getElementById("nmBodyIn") as HTMLTextAreaElement | null)?.value ?? n.data.body) : n.data.body;
  const out = editable(n) && !isCodeNode(n.data) ? [...new Set(findMentions(body, targets(), n.data.id).map((h) => h.id))] : [];
  const into = mentionedBy({ id: n.data.id, title: n.data.title }, nodes.map((x) => x.data), (x) => isSealedNode(x) || isCodeNode(x)).map((x) => x.id);
  const linked = hooks.linked(n.data.id);
  const html =
    sec("note.foot.cites", cites) +
    sec("note.foot.docs", docs) +
    sec("note.foot.out", out.map(chip).join("")) +
    sec("note.foot.in", into.map(chip).join("")) +
    sec("note.foot.linked", linked.map(chip).join(""));
  foot.innerHTML = html || `<div class="nm-foot-none">${t("note.foot.none")}</div>`;
}

function renderSide(n: GNode): void {
  const cur = nodeColor(n.data).toLowerCase();
  const light = isLight();
  $("nmColors").innerHTML = NODE_COLORS.map(
    (c) => `<button type="button" class="csw${c === cur ? " on" : ""}" data-c="${c}" style="--c:${col(c, light)}" title="${c}"></button>`,
  ).join("");
  $("nmKeys").innerHTML = KEYS.filter((k) => !k.show || k.show(n))
    .map((k) => {
      const on = k.on?.(n) ?? false;
      const label = k.id === "edit" && on ? t("note.key.done") : t(k.label);
      return (
        `<button type="button" data-key="${k.id}" class="nm-key${on ? " on" : ""}${k.danger ? " danger" : ""}"${k.disabled?.(n) ? " disabled" : ""}${k.title ? ` title="${t(k.title)}"` : ""}>` +
        `<span class="ic">${k.id === "edit" && on ? "✓" : k.icon}</span>${label}</button>`
      );
    })
    .join("");
}

// ---- 反白與螢光筆 ----

/** 可以標記的節點：一般筆記（程式碼、文件、對話節點不用 Markdown） */
const markable = (n: GNode) => editable(n) && !isCodeNode(n.data);
const BLOCKS = "p, li, h1, h2, h3, h4, h5, h6, td, th, pre, blockquote";
/** 行內格式：反白只包到一部分時擴大到整個（不然原文的符號會和標記交錯） */
const INLINE = new Set(["STRONG", "EM", "DEL", "S", "CODE"]);

/** 把範圍兩端擴大到包住整個行內格式；回傳兩端有沒有擴大 */
function widen(r: Range, body: Element): Edges {
  const edges: Edges = {};
  for (let el = (r.startContainer instanceof Element ? r.startContainer : r.startContainer.parentElement); el && el !== body; el = el.parentElement) {
    if (INLINE.has(el.tagName) && !el.contains(r.endContainer)) {
      r.setStartBefore(el);
      edges.lead = true;
    }
  }
  for (let el = (r.endContainer instanceof Element ? r.endContainer : r.endContainer.parentElement); el && el !== body; el = el.parentElement) {
    if (INLINE.has(el.tagName) && !el.contains(r.startContainer)) {
      r.setEndAfter(el);
      edges.trail = true;
    }
  }
  return edges;
}

function hideSelBar(): void {
  selTarget = null;
  $("nmSelBar").classList.remove("show");
}

/** 改寫內文（一個復原點）；對不到原文時提示 */
function rewrite(n: GNode, body: string | null): void {
  if (body === null) return toast(t("note.sel.fail"));
  hooks.rewriteBody(n.data.id, body, t("note.hist.mark"));
  window.getSelection()?.removeAllRanges();
  render(true);
}

/** 這個 <mark> 是書頁上第幾個內容相同的標記 */
function markTarget(body: Element, m: Element): SelTarget {
  const text = (m.textContent ?? "").trim();
  const same = [...body.querySelectorAll<Element>("mark")].filter((x) => (x.textContent ?? "").trim() === text);
  return { kind: "mark", text, nth: same.indexOf(m) };
}

/** 放開滑鼠後：反白了一段字（或點了已經有的標記）就在旁邊顯示小工具列 */
function onPointerUp(e: MouseEvent): void {
  const n = curId ? hooks.node(curId) : undefined;
  // 一般筆記在 Markdown 區裡找（螢光筆要對回原文）；程式碼、文件、對話節點只能問書僮
  const body = $("nmPage").querySelector(n && markable(n) ? ".nm-body .md" : ".nm-body");
  if (editing || !n || !body) return hideSelBar();
  const sel = window.getSelection();
  let target: SelTarget | null = null;
  let rect: DOMRect | null = null;
  if (!sel || sel.isCollapsed || !sel.rangeCount) {
    // 沒有反白：點在已經有的標記上
    const m = (e.target as Element).closest("mark");
    if (m && body.contains(m) && !(e.target as Element).closest(".nref")) {
      target = markTarget(body, m);
      rect = m.getBoundingClientRect();
    }
  } else {
    const r = sel.getRangeAt(0);
    if (!body.contains(r.commonAncestorContainer)) return hideSelBar();
    const hit = [...body.querySelectorAll("mark")].find((m) => r.intersectsNode(m));
    rect = r.getBoundingClientRect();
    if (hit) target = markTarget(body, hit);
    else {
      const block = (x: Node) => (x instanceof Element ? x : x.parentElement)?.closest(BLOCKS);
      if (block(r.startContainer) !== block(r.endContainer)) {
        toast(t("note.sel.oneBlock"));
        return hideSelBar();
      }
      const wide = r.cloneRange();
      const edges = widen(wide, body);
      const text = wide.toString().trim();
      if (!text) return hideSelBar();
      const pre = document.createRange();
      pre.setStart(body, 0);
      pre.setEnd(wide.startContainer, wide.startOffset);
      target = { kind: "text", text, nth: countIn(pre.toString(), text), edges };
    }
  }
  if (!target || !rect) return hideSelBar();
  selTarget = target;
  const bar = $("nmSelBar");
  const canMark = markable(n);
  const actions = SEL_ACTIONS.filter((a) => a.on.includes(target.kind) && (canMark || !a.mark) && !(a.ai && aiOff()));
  if (!actions.length) return hideSelBar();
  bar.innerHTML = actions
    .map((a) => `<button type="button" data-sel="${a.id}"><span class="ic">${a.icon}</span>${t(a.label)}</button>`)
    .join("");
  bar.classList.add("show");
  const w = bar.offsetWidth;
  bar.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, rect.left + rect.width / 2 - w / 2))}px`;
  bar.style.top = `${rect.top > 60 ? rect.top - bar.offsetHeight - 8 : rect.bottom + 8}px`;
}

/** 筆記模式開著、沒有在打字時的按鍵：← → 上一則／下一則，Enter 編輯。有處理時回傳 true */
export function noteKey(key: string): boolean {
  const n = curId ? hooks.node(curId) : undefined;
  if (!n) return false;
  if (key === "ArrowLeft") go(step(n, -1));
  else if (key === "ArrowRight") go(step(n, 1));
  else if (key === "Enter" && editable(n)) setEditing(true);
  else if (key === "Backspace") back();
  else return false;
  return true;
}

export function initNoteMode(h: NoteHooks): void {
  hooks = h;
  onLangChange(() => refreshNote());
  $("nmClose").addEventListener("click", () => closeNote());
  $("nmIdxToggle").addEventListener("click", () => settings.set({ noteIdx: !settings.get().noteIdx }));
  $("nmIdxOpen").addEventListener("click", () => settings.set({ noteIdx: true }));
  $("nmIdxView").addEventListener("click", () => settings.set({ noteTree: !settings.get().noteTree }));
  makeResizable(document.querySelector<HTMLElement>("#noteDlg .nm-left")!, "nmleft", ["r"]);
  makeResizable(document.querySelector<HTMLElement>("#noteDlg .nm-side")!, "nmside", ["l"]);
  let idxOn = `${settings.get().noteIdx}${settings.get().noteTree}`;
  settings.subscribe((s) => {
    if (`${s.noteIdx}${s.noteTree}` === idxOn) return;
    idxOn = `${s.noteIdx}${s.noteTree}`;
    if (noteOpen()) renderIndex();
  });
  $("nmIdx").addEventListener("click", (e) => {
    // 索引檢視：▾／▸ 收合、展開
    const tog = (e.target as Element).closest<HTMLElement>("[data-tog]")?.dataset.tog;
    if (tog) {
      if (!folded.delete(tog)) folded.add(tog);
      return renderIndex();
    }
    const row = (e.target as Element).closest<HTMLElement>(".nm-irow");
    if (row?.dataset.id) go(row.dataset.id);
  });
  $("nmKeys").addEventListener("click", (e) => {
    const id = (e.target as Element).closest<HTMLElement>("[data-key]")?.dataset.key;
    const n = curId ? hooks.node(curId) : undefined;
    const k = KEYS.find((x) => x.id === id);
    if (k && n && !k.disabled?.(n)) k.run(n);
  });
  $("nmColors").addEventListener("click", (e) => {
    const c = (e.target as Element).closest<HTMLElement>(".csw")?.dataset.c;
    if (!c || !curId) return;
    hooks.setColor(curId, c);
    sfx("color");
    render(false);
  });
  const page = $("nmPage");
  // 反白與螢光筆：放開滑鼠時判斷；按在工具列以外、捲動書頁時收起
  page.addEventListener("mouseup", (e) => setTimeout(() => onPointerUp(e), 0));
  $("nmScroll").addEventListener("scroll", hideSelBar, { passive: true });
  $("noteDlg").addEventListener("mousedown", (e) => {
    if (!(e.target as Element).closest("#nmSelBar")) hideSelBar();
  });
  const bar = $("nmSelBar");
  // 按工具列時不要讓反白消失
  bar.addEventListener("mousedown", (e) => e.preventDefault());
  bar.addEventListener("click", (e) => {
    const id = (e.target as Element).closest<HTMLElement>("[data-sel]")?.dataset.sel;
    const a = SEL_ACTIONS.find((x) => x.id === id);
    const n = curId ? hooks.node(curId) : undefined;
    const s = selTarget;
    hideSelBar();
    if (a && n && s) a.run(n, s);
  });
  page.addEventListener("click", (e) => {
    const el = e.target as Element;
    const ref = el.closest<HTMLElement>(".nref");
    if (ref?.dataset.id) {
      e.preventDefault();
      return go(ref.dataset.id);
    }
    const cite = el.closest<HTMLElement>("[data-cite]")?.dataset.cite;
    if (cite) return hooks.openCite(cite);
    const doc = el.closest<HTMLElement>("[data-doc]")?.dataset.doc;
    if (doc) return hooks.openDoc(doc);
    if (el.closest("[data-chatnode]") && curId) hooks.openChatNode(curId);
  });
  page.addEventListener("dblclick", (e) => {
    if (editing || !(e.target as Element).closest(".nm-body, .nm-title") || (e.target as Element).closest(".nref, .dl")) return;
    setEditing(true);
  });
  page.addEventListener("input", (e) => {
    const el = e.target as HTMLElement;
    if (!curId) return;
    if (el.id === "nmTitleIn") {
      const v = (el as HTMLInputElement).value;
      hooks.setTitle(curId, v);
      const tt = $("nmIdx").querySelector(`.nm-irow[data-id="${curId}"] .tt`);
      if (tt) tt.textContent = v || t("common.untitled");
    } else if (el.id === "nmBodyIn") {
      hooks.setBody(curId, (el as HTMLTextAreaElement).value);
      const n = hooks.node(curId);
      if (n) renderFoot(n);
    }
  });
  page.addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLElement && e.target.id === "nmTitleIn" && e.key === "Enter") {
      e.preventDefault();
      document.getElementById("nmBodyIn")?.focus();
    }
    // Ctrl+Enter：完成編輯
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && editing) {
      e.preventDefault();
      setEditing(false);
    }
  });
}

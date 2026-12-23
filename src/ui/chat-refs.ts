/**
 * 對話頁「將參考 N 則筆記」的 N 點一下：列出這一輪會參考的筆記（名稱、字數），太多時捲動。
 * 排成和草稿清單一樣的資料夾式索引（依筆記之間的關係分上下層）。點一列（或它的［✕］）讓那則筆記連同底下的子項都不參考
 * （變灰、按鈕換成［＋］）；不參考的列再點一下（或［＋］）只把那一則改回參考，
 * 下面可以「全部參考」或「全部不參考」。不參考的筆記在這段對話裡一直不給 AI，開新對話時恢復。
 * 有被截斷的筆記時，下面說明字數上限（激活的節點依上下文長度分配，線上服務不限制）。
 * 小視窗貼在參考範圍的上方，拖曳右上角調整大小（settings.boxPx.refs，雙擊恢復預設）；點名稱在圖上選取那個節點。
 * Esc、點外面或再點一次 N 關閉。
 */
import { t as tr } from "../i18n";
import { BODY_CHARS, FILE_CHARS, focusBudget, refBudget } from "../ai/chat";
import { activeConfig } from "../ai/client";
import { makeCornerResizable } from "./dlg-resize";
import { settings } from "../state/settings";
import { type TreeEdge, buildTree } from "../app/draft-tree";
import { STATUSES, statusKey } from "../core/problem";
import { TYPE_ICONS } from "./draft-list";

export interface RefRow {
  id: string;
  title: string;
  /** 實際交給 AI 的字數（標題加截斷後的內文） */
  chars: number;
  /** 原本的字數（標題加完整內文）；比 chars 多表示被截斷了 */
  full: number;
  /** 對話節點（💬） */
  chat: boolean;
  type: string;
  status: string | null;
  /** 編號，例如 N-05 */
  label: string;
  /** 使用者選了不參考 */
  off: boolean;
}

/** 參考清單的操作：把幾則筆記設成不參考（off）或參考、全部參考／全部不參考 */
export interface RefHooks {
  set(ids: string[], off: boolean): void;
  all(off: boolean): void;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

let box: HTMLElement | null = null;
let hooks: RefHooks | null = null;
let edges: TreeEdge[] = [];
/** 目前畫出來的每一列：參不參考、底下的子孫（點一列時用） */
let shown = new Map<string, { off: boolean; below: string[] }>();

function ensure(): HTMLElement {
  if (box) return box;
  box = document.createElement("div");
  box.id = "chatRefs";
  box.className = "pop";
  box.innerHTML = `<div class="cr-head"><span class="cr-title"></span><button type="button" class="cr-x" title="${tr("common.close")}">✕</button></div><div class="cr-list"></div><div class="cr-acts"><button type="button" data-all="on">${tr("chat.refs.allOn")}</button><button type="button" data-all="off">${tr("chat.refs.allOff")}</button></div><div class="cr-foot"></div>`;
  $chat().appendChild(box);
  makeCornerResizable(box, "refs", true);
  // 預設高度跟著內容、最多 300px；拖過大小之後照拖的高度
  box.classList.toggle("sized", settings.get().boxPx.refs.h > 0);
  box.addEventListener("pointerdown", (e) => {
    if ((e.target as Element).closest(".box-grip, .box-edge")) box!.classList.add("sized");
  });
  box.addEventListener("dblclick", (e) => {
    if ((e.target as Element).closest(".box-grip, .box-edge")) box!.classList.remove("sized");
  });
  box.addEventListener("click", (e) => {
    const el = e.target as Element;
    if (el.closest(".cr-x")) return closeChatRefs();
    const all = el.closest<HTMLElement>("[data-all]")?.dataset.all;
    if (all) return hooks?.all(all === "off");
    // 點一列或它的［✕］／［＋］：參考中的連同底下一起不參考；不參考的只把這一則改回參考
    const id = el.closest<HTMLElement>("[data-id]")?.dataset.id;
    const r = id ? shown.get(id) : undefined;
    if (id && r) hooks?.set(r.off ? [id] : [id, ...r.below], !r.off);
  });
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (chatRefsOpen() && !(e.target as Element).closest("#chatRefs, .sc-n")) closeChatRefs();
    },
    true,
  );
  return box;
}

const $chat = () => document.getElementById("chatDlg")!;

export const chatRefsOpen = () => !!box?.classList.contains("show");

export function closeChatRefs(): void {
  box?.classList.remove("show");
}

/** 在 anchor 上方打開；再點一次同一個 anchor 就關掉。links：筆記之間的關係（排上下層用） */
export function toggleChatRefs(anchor: HTMLElement, rows: RefRow[], links: TreeEdge[], h: RefHooks): void {
  if (chatRefsOpen()) return closeChatRefs();
  const b = ensure();
  hooks = h;
  edges = links;
  fill(rows);
  b.classList.add("show");
  const r = anchor.getBoundingClientRect();
  b.style.left = `${Math.max(8, Math.min(window.innerWidth - b.offsetWidth - 8, r.left - 10))}px`;
  b.style.bottom = `${window.innerHeight - r.top + 6}px`;
}

/** 開著時換成最新的清單（對話與文件的內容讀完後字數會變） */
export function refreshChatRefs(rows: RefRow[], links: TreeEdge[]): void {
  edges = links;
  if (chatRefsOpen()) fill(rows);
}

/** 一列：縮排線（和草稿清單同一套 CSS）、類型圖示、編號、名稱、字數、［✕］／［＋］ */
function row(r: RefRow, t: { depth: number; last: boolean; guides: boolean[] }, kids: boolean): string {
  const lines = t.depth ? t.guides.map((x) => `<span class="dt-gl${x ? " on" : ""}"></span>`).join("") + `<span class="dt-gc${t.last ? " last" : ""}"></span>` : "";
  const st = STATUSES[r.type] ? `<small>${tr(statusKey(r.type, r.status))}</small>` : "";
  const n =
    r.full > r.chars
      ? `<span class="cr-n cut" title="${tr("chat.refs.cut.title")}">${tr("chat.refs.cut", { n: r.chars.toLocaleString(), full: r.full.toLocaleString() })}</span>`
      : `<span class="cr-n">${tr("chat.refs.chars", { n: r.chars.toLocaleString() })}</span>`;
  return (
    `<div class="cr-row${r.off ? " off" : ""}" data-id="${esc(r.id)}" title="${tr(r.off ? "chat.refs.on" : "chat.refs.off")}">` +
    `<span class="dt-gs">${lines}<span class="dt-tog${kids ? " open" : t.depth ? " leaf" : ""}"></span></span>` +
    `<span class="dt-ico">${TYPE_ICONS[r.type] ?? "•"}</span>` +
    `<span class="dt-lb">${esc(r.label)}</span>` +
    `<span class="cr-name">${esc(r.title || tr("common.untitled"))}</span>${st}${n}` +
    `<span class="dt-btns"><button type="button"${r.off ? "" : " data-del"}>${r.off ? "＋" : "✕"}</button></span>` +
    `</div>`
  );
}

function fill(rows: RefRow[]) {
  const b = ensure();
  const list = b.querySelector(".cr-list")!;
  const top = list.scrollTop;
  const on = rows.filter((r) => !r.off);
  const total = on.reduce((a, r) => a + r.chars, 0);
  b.querySelector(".cr-title")!.textContent = tr("chat.refs.head", { n: on.length, chars: total.toLocaleString() });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const tree = buildTree(
    rows.map((r) => ({ id: r.id, type: r.type, isNew: false })),
    edges,
  );
  shown = new Map(
    tree.map((t, i) => {
      const below: string[] = [];
      for (let j = i + 1; j < tree.length && tree[j].depth > t.depth; j++) below.push(tree[j].id);
      return [t.id, { off: byId.get(t.id)!.off, below }];
    }),
  );
  list.innerHTML = rows.length ? tree.map((t, i) => row(byId.get(t.id)!, t, (tree[i + 1]?.depth ?? 0) > t.depth)).join("") : `<div class="cr-empty">${tr("chat.refs.none")}</div>`;
  b.querySelector<HTMLElement>(".cr-acts")!.hidden = !rows.length;
  list.scrollTop = top;
  // 有被截斷的筆記時說明上限，並建議激活（激活的筆記給得比較多）
  const foot = b.querySelector<HTMLElement>(".cr-foot")!;
  foot.hidden = !rows.some((r) => r.full > r.chars);
  const budget = focusBudget(activeConfig().ctx);
  foot.textContent =
    tr("chat.refs.limit", { total: refBudget(activeConfig().ctx).toLocaleString(), body: BODY_CHARS, file: FILE_CHARS.toLocaleString() }) +
    (Number.isFinite(budget) ? tr("chat.refs.focusCtx", { n: budget.toLocaleString() }) : tr("chat.refs.focusAll"));
}

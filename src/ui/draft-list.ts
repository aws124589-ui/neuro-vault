/**
 * AI 草稿清單（問答或對話面板）：邊答邊建圖長出來的節點、新關聯與內文補充，排成資料夾式的索引。
 * 索引列出草稿、這次對話直接寫入的節點，以及和它們相連的既有節點（整個相連範圍），看得出誰接在誰底下。
 * 草稿旁邊有［＋］加入、［✕］不要；也可以一次全部加入或全部捨棄。在圖上點草稿會標出對應的那一列。
 * 草稿只有一份（編輯器的草稿層），清單顯示在目前打開的面板裡（setDraftHost）。
 */
import type { DraftTreeItem, DraftView } from "../app/graph-editor";
import { STATUSES, statusKey } from "../core/problem";
import { $ } from "./dom";
import { t as tr } from "../i18n";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export interface DraftHooks {
  view(): DraftView;
  accept(nodeKeys: string[], edges: number[], bodies: number[]): Promise<void>;
  /** 什麼都不給時全部捨棄 */
  discard(keys?: string[], edges?: number[], bodies?: number[]): void;
  /** 開新對話：忘掉上一段對話直接寫入的節點 */
  forget(): void;
  /** 在圖上標出並飛到草稿 */
  pick(key: string | null): void;
  /** 飛到既有節點 */
  goto(id: string): void;
  nodeLabel(id: string): string;
}

let hooks: DraftHooks;
let busy = false;
let host = "qaDrafts";

/** 索引裡節點類型的小圖示（對話的參考清單也用） */
export const TYPE_ICONS: Record<string, string> = { question: "?", cause: "!", solution: "➜", document: "▤", file: "📄", code: "⌨", chat: "💬" };

/** 清單要畫在哪個元素裡（問答或對話面板） */
export function setDraftHost(id: string): void {
  if (host === id) return;
  $(host).innerHTML = "";
  $(host).classList.remove("show");
  host = id;
  renderDrafts();
}

/** 目前的草稿（對話重新叫出草稿時比對用） */
export const currentDrafts = (): DraftView => hooks.view();

export function draftCount(): number {
  const v = hooks.view();
  return v.nodes.length + v.links.length + v.bodies.length;
}

/** 全部的待決項目：n:草稿 key、e:關聯索引、b:內文補充索引 */
const idsOf = (v: DraftView) => [...v.nodes.map((n) => `n:${n.key}`), ...v.links.map((l) => `e:${l.index}`), ...v.bodies.map((b) => `b:${b.index}`)];

const buttons = (id: string) =>
  `<span class="dt-btns"><button type="button" data-add="${esc(id)}" title="${tr("dr.one.add")}">＋</button><button type="button" data-del="${esc(id)}" title="${tr("dr.one.drop")}">✕</button></span>`;

/**
 * 使用者手動收合（true）或展開（false）的列（草稿用 k:key、節點用 i:id）。
 * 沒有手動設定的列：底下沒有草稿、也沒有這次寫入的節點（和這次對話無關的分枝）就自動收合。
 */
const folded = new Map<string, boolean>();
const rowId = (r: DraftTreeItem) => (r.state === "draft" ? `k:${r.key}` : `i:${r.id}`);

/** 一列底下的子孫：幾列、其中幾個草稿、有沒有新的（草稿或這次寫入） */
interface Below {
  kids: number;
  drafts: number;
  fresh: boolean;
}
const isShut = (r: DraftTreeItem, b: Below) => b.kids > 0 && (folded.get(rowId(r)) ?? !b.fresh);

/** 縮排線（真的線段，畫在 CSS 裡）＋收合鈕 */
function guides(r: DraftTreeItem, kids: number, shut: boolean): string {
  const lines = r.depth ? r.guides.map((x) => `<span class="dt-gl${x ? " on" : ""}"></span>`).join("") + `<span class="dt-gc${r.last ? " last" : ""}"></span>` : "";
  const tog = kids
    ? `<span class="dt-tog${shut ? "" : " open"}" data-tog="${esc(rowId(r))}"${shut ? " data-shut" : ""} title="${tr(shut ? "dr.expand" : "dr.collapse")}">${shut ? "▸" : "▾"}</span>`
    : `<span class="dt-tog${r.depth ? " leaf" : ""}"></span>`;
  return `<span class="dt-gs">${lines}${tog}</span>`;
}

function treeRow(r: DraftTreeItem, v: DraftView, b: Below, shut: boolean): string {
  const st = STATUSES[r.type] ? `<small>${tr(statusKey(r.type, r.status))}</small>` : "";
  const d = r.state === "draft" ? v.nodes.find((n) => n.key === r.key) : undefined;
  const tip = d ? [d.body, d.basis.length ? tr("dr.basis", { list: d.basis.map((id) => hooks.nodeLabel(id)).join(tr("common.listSep")) }) : ""].filter(Boolean).join("\n") : "";
  const attr = r.state === "draft" ? ` data-key="${esc(r.key!)}"` : ` data-node="${esc(r.id!)}"`;
  return (
    `<div class="dt-row ${r.state}${r.state === "draft" && r.key === v.picked ? " on" : ""}"${attr}${tip ? ` title="${esc(tip)}"` : ""}>` +
    guides(r, b.kids, shut) +
    `<span class="dt-ico">${TYPE_ICONS[r.type] ?? "•"}</span>` +
    (r.label ? `<span class="dt-lb">${esc(r.label)}</span>` : "") +
    `<span class="dt-tt">${esc(r.title || tr("common.untitled"))}</span>${st}` +
    // 收起來的分枝：藏了幾列；藏到草稿時用白字提醒
    (shut ? `<small class="dt-hid${b.drafts ? " has" : ""}"${b.drafts ? ` title="${tr("dr.hidDrafts", { n: b.drafts })}"` : ""}>+${b.kids}</small>` : "") +
    (r.state === "draft" ? buttons(`n:${r.key}`) : r.state === "recent" ? `<em class="dt-new">${tr("dr.new")}</em>` : "") +
    "</div>"
  );
}

/** 整棵樹：收合的列底下的子孫都不畫 */
function treeRows(v: DraftView): string {
  const rows = v.tree;
  let out = "";
  let hideBelow = Infinity;
  rows.forEach((r, i) => {
    if (r.depth > hideBelow) return;
    hideBelow = Infinity;
    const b: Below = { kids: 0, drafts: 0, fresh: false };
    for (let j = i + 1; j < rows.length && rows[j].depth > r.depth; j++) {
      b.kids++;
      if (rows[j].state === "draft") b.drafts++;
      if (rows[j].state !== "node") b.fresh = true;
    }
    const shut = isShut(r, b);
    out += treeRow(r, v, b, shut);
    if (shut) hideBelow = r.depth;
  });
  return out;
}

export function renderDrafts(): void {
  const v = hooks.view();
  const box = $(host);
  const pending = idsOf(v).length;
  if (!pending && !v.tree.length) {
    box.innerHTML = "";
    box.classList.remove("show");
    return;
  }
  box.classList.add("show");
  const recent = v.tree.filter((r) => r.state === "recent").length;
  const parts = [v.nodes.length ? tr("dr.nodes", { n: v.nodes.length }) : "", v.links.length ? tr("dr.links", { n: v.links.length }) : "", v.bodies.length ? tr("dr.bodies", { n: v.bodies.length }) : ""].filter(Boolean);
  const head = pending ? tr("dr.pending", { parts: parts.join(tr("common.listSep")) }) : tr("dr.recent", { n: recent });
  box.innerHTML =
    `<div class="dr-head"><b>${tr("dr.title")}</b><span>${head}</span></div>` +
    `<div class="dt-tree">${treeRows(v)}</div>` +
    (v.links.length
      ? `<div class="dt-sub">${tr("dr.sub.links")}</div>` +
        v.links.map((l) => `<div class="dt-row draft"${l.why ? ` title="${esc(l.why)}"` : ""}><span class="dt-tt">${esc(l.a)} ⇄ ${esc(l.b)}</span>${buttons(`e:${l.index}`)}</div>`).join("")
      : "") +
    (v.bodies.length
      ? `<div class="dt-sub">${tr("dr.sub.bodies")}</div>` +
        v.bodies
          .map((b) => `<div class="dt-row draft" data-node="${esc(b.id)}" title="${esc(b.text)}"><span class="dt-tt">${tr("dr.body", { name: esc(b.title) })}</span>${buttons(`b:${b.index}`)}</div>`)
          .join("")
      : "") +
    (pending
      ? `<div class="dr-actions"><button type="button" data-act="ok"${busy ? " disabled" : ""}>${tr("dr.add", { n: pending })}</button><button type="button" data-act="drop"${busy ? " disabled" : ""}>${tr("dr.drop")}</button></div>`
      : "");
}

/** 圖上選取（或取消選取）了草稿：清單標出那一列 */
export function markDraft(key: string | null): void {
  renderDrafts();
  if (key) $(host).querySelector(`[data-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: "nearest" });
}

/** 刪除圖上選取的草稿（Delete 鍵；連到它的草稿連結一起刪） */
export function removePickedDraft(key: string): void {
  hooks.discard([key]);
  renderDrafts();
}

export function clearDrafts(): void {
  hooks.discard();
  renderDrafts();
}

/** 開新對話：索引不再列出上一段對話直接寫入的節點 */
export function forgetRecent(): void {
  hooks.forget();
  folded.clear();
  renderDrafts();
}

const pick = (ids: string[], p: string) => ids.filter((x) => x.startsWith(p)).map((x) => x.slice(2));

async function accept(ids: string[]) {
  busy = true;
  renderDrafts();
  try {
    await hooks.accept(pick(ids, "n:"), pick(ids, "e:").map(Number), pick(ids, "b:").map(Number));
  } finally {
    busy = false;
    renderDrafts();
  }
}

/** 全部加入 */
export function acceptAllDrafts(): Promise<void> {
  const ids = idsOf(hooks.view());
  return ids.length ? accept(ids) : Promise.resolve();
}

function onClick(e: Event) {
  const t = e.target as HTMLElement;
  const act = t.closest<HTMLElement>("[data-act]")?.dataset.act;
  if (act === "drop") return clearDrafts();
  if (act === "ok") return void acceptAllDrafts();
  // 收合／展開
  const tog = t.closest<HTMLElement>("[data-tog]");
  if (tog) {
    folded.set(tog.dataset.tog!, !("shut" in tog.dataset));
    return renderDrafts();
  }
  if (busy) return;
  // ［＋］加入、［✕］不要（單一項目）
  const add = t.closest<HTMLElement>("[data-add]")?.dataset.add;
  if (add) return void accept([add]);
  const del = t.closest<HTMLElement>("[data-del]")?.dataset.del;
  if (del) {
    const ids = [del];
    hooks.discard(pick(ids, "n:"), pick(ids, "e:").map(Number), pick(ids, "b:").map(Number));
    return renderDrafts();
  }
  // 點一列：在圖上標出草稿，或飛到既有節點
  const key = t.closest<HTMLElement>("[data-key]")?.dataset.key;
  const node = t.closest<HTMLElement>("[data-node]")?.dataset.node;
  if (key) {
    hooks.pick(key);
    renderDrafts();
  } else if (node) hooks.goto(node);
}

/** hosts：可以放清單的元素（問答、對話） */
export function initDrafts(h: DraftHooks, hosts: string[]): void {
  hooks = h;
  for (const id of hosts) $(id).addEventListener("click", onClick);
}

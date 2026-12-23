/**
 * 背包：跨分頁暫存節點（像遊戲的小背包）。
 * - 多選的節點用批量工具列「🎒 複製」或「🎒 移動」放進來；只記節點 id，原節點在放下之前都不動
 * - 「放到這個分頁…」後點畫布上的位置，Rust 在一個交易裡建立新的節點（移動的同時刪除原節點）
 * - 只在記憶體，關閉程式就清空；背包裡有東西時關閉程式要先確認
 * - 受保護的分頁不能放進背包，也不能放入（docs/data-format.md §2.2「搬到其他分頁」）
 */
import * as api from "../data/api";
import type { Tab, TabContent } from "../data/types";
import { onLangChange, t } from "../i18n";
import { ask } from "./dialog";
import { $ } from "./dom";
import { toast } from "./toast";

export interface BackpackItem {
  nodeId: string;
  tabId: string;
  /** 放進來時的編號與標題（只用來顯示） */
  label: string;
  title: string;
  /** true：複製（原節點保留）；false：移動 */
  keep: boolean;
}

export interface BackpackHooks {
  /** 目前多選的節點 */
  picked(): string[];
  nodeInfo(id: string): { label: string; title: string } | null;
  activeTab(): Tab | undefined;
  allTabs(): Tab[];
  flush(): Promise<void>;
  placeFor(hint: string, cb: (w: { x: number; y: number }) => void): void;
  recordUndo(what: string): Promise<void>;
  pushHistory(tabId: string, what: string, snap: TabContent): void;
  /** 重新讀入目前分頁（放下後） */
  reload(): Promise<void>;
  setPicked(ids: string[]): void;
}

let hooks: BackpackHooks;
let items: BackpackItem[] = [];
let open = false;

export const backpackCount = () => items.length;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** 把多選的節點放進背包；已經在背包裡的改成這次的方式 */
export function addPicked(keep: boolean): void {
  const tab = hooks.activeTab();
  const ids = hooks.picked();
  if (!tab || !ids.length) return;
  if (tab.locked) return toast(t("bp.lockedSrc"));
  let added = 0;
  for (const id of ids) {
    const info = hooks.nodeInfo(id);
    if (!info) continue;
    const old = items.find((x) => x.nodeId === id);
    if (old) old.keep = keep;
    else {
      items.push({ nodeId: id, tabId: tab.id, label: info.label, title: info.title, keep });
      added++;
    }
  }
  toast(t(keep ? "bp.addedCopy" : "bp.addedMove", { n: ids.length, total: items.length }) + (added < ids.length ? t("bp.updated", { n: ids.length - added }) : ""));
  render();
}

function tabName(id: string) {
  return hooks.allTabs().find((x) => x.id === id)?.name ?? t("bp.goneTab");
}

function render() {
  const btn = $("bpBtn");
  btn.classList.toggle("show", items.length > 0);
  btn.textContent = `🎒 ${items.length}`;
  const box = $("bpBox");
  box.classList.toggle("show", open && items.length > 0);
  if (!open || !items.length) return;
  const groups: string[] = [];
  for (const it of items) if (!groups.includes(it.tabId)) groups.push(it.tabId);
  const moves = items.filter((x) => !x.keep).length;
  box.innerHTML =
    `<div class="bp-head"><span>${t("bp.title", { n: items.length })}</span><button type="button" class="xbtn" data-bp="close">✕</button></div>` +
    `<div class="bp-note">${t("bp.note")}</div>` +
    `<div class="bp-list">` +
    groups
      .map(
        (g) =>
          `<div class="bp-tab">${esc(tabName(g))}</div>` +
          items
            .filter((x) => x.tabId === g)
            .map(
              (x) =>
                `<div class="bp-row" data-id="${x.nodeId}"><span class="bp-id">${esc(x.label)}</span><span class="bp-tt">${esc(x.title || t("common.untitled"))}</span>` +
                `<button type="button" class="bp-mode${x.keep ? "" : " mv"}" data-bp="mode" title="${t("bp.mode.title")}">${t(x.keep ? "bp.copy" : "bp.move")}</button>` +
                `<button type="button" class="bp-x" data-bp="remove" title="${t("bp.remove")}">✕</button></div>`,
            )
            .join(""),
      )
      .join("") +
    `</div><div class="bp-foot"><button type="button" class="primary" data-bp="drop">${t("bp.drop")}</button><button type="button" data-bp="clear">${t("bp.clear")}</button></div>` +
    (moves ? `<div class="bp-note">${t("bp.moveNote", { n: moves })}</div>` : "");
}

/** 分頁移走節點之前的內容（替原分頁記復原點） */
async function tabSnapshot(tab: Tab): Promise<TabContent> {
  const [nodes, relations, docs, citations] = await Promise.all([api.nodes.list(tab.id), api.relations.list(tab.id), api.attachments.list(tab.id), api.citations.list(tab.id)]);
  return { nodes, relations, zones: tab.zones, sources: docs.sources, attachments: docs.attachments, citations };
}

function startDrop() {
  const tab = hooks.activeTab();
  if (!tab || !items.length) return;
  if (tab.locked) return toast(t("bp.lockedDst"));
  open = false;
  render();
  hooks.placeFor(t("bp.placeHint", { n: items.length }), (w) => void dropAt(tab, w).catch((e) => toast(e instanceof Error ? e.message : String(e))));
}

async function dropAt(tab: Tab, w: { x: number; y: number }) {
  const list = items.slice();
  await hooks.flush();
  // 移走節點的原分頁：先記下移走之前的內容，放下成功後替它們記復原點
  const fromIds = [...new Set(list.filter((x) => !x.keep && x.tabId !== tab.id).map((x) => x.tabId))];
  const before = new Map<string, TabContent>();
  for (const id of fromIds) {
    const src = hooks.allTabs().find((x) => x.id === id);
    if (src && !src.locked) before.set(id, await tabSnapshot(src));
  }
  await hooks.recordUndo(t("bp.hist", { n: list.length }));
  const rep = await api.nodes.carry(
    list.map((x) => ({ node_id: x.nodeId, keep: x.keep })),
    tab.id,
    w.x,
    w.y,
  );
  for (const id of rep.from_tabs) {
    const snap = before.get(id);
    if (snap) hooks.pushHistory(id, t("bp.histOut", { n: list.filter((x) => x.tabId === id && !x.keep).length, name: tab.name }), snap);
  }
  // 放好的與找不到的都從背包拿掉
  const done = new Set([...rep.placed.map((p) => p[0]), ...rep.missing]);
  items = items.filter((x) => !done.has(x.nodeId));
  await hooks.reload();
  hooks.setPicked(rep.placed.map((p) => p[1]));
  render();
  toast(
    t("bp.dropped", { n: rep.placed.length }) +
      (rep.cut_links ? t("bp.cut", { n: rep.cut_links }) : "") +
      (rep.missing.length ? t("bp.missing", { n: rep.missing.length }) : ""),
  );
}

/** 關閉程式前：背包裡有東西時先確認（背包只在記憶體，關掉就沒了；原節點都還在原本的分頁）。可以關閉時回傳 true */
export async function backpackCloseOk(): Promise<boolean> {
  if (!items.length) return true;
  return ask({ title: t("bp.closeTitle"), msg: t("bp.closeAsk", { n: items.length }), ok: t("bp.closeOk"), danger: true });
}

export function initBackpack(h: BackpackHooks): void {
  hooks = h;
  $("bpBtn").addEventListener("click", () => {
    open = !open;
    render();
  });
  $("bpBox").addEventListener("click", async (e) => {
    const el = (e.target as Element).closest<HTMLElement>("[data-bp]");
    if (!el) return;
    const id = el.closest<HTMLElement>(".bp-row")?.dataset.id;
    switch (el.dataset.bp) {
      case "close":
        open = false;
        break;
      case "mode": {
        const it = items.find((x) => x.nodeId === id);
        if (it) it.keep = !it.keep;
        break;
      }
      case "remove":
        items = items.filter((x) => x.nodeId !== id);
        break;
      case "clear":
        if (!(await ask({ title: t("bp.clear"), msg: t("bp.clearAsk", { n: items.length }), ok: t("bp.clear") }))) return;
        items = [];
        break;
      case "drop":
        return startDrop();
    }
    render();
  });
  onLangChange(render);
  render();
}

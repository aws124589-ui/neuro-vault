/** 全域搜尋視窗（Ctrl+F）：輸入即搜尋，↑↓ 選擇、Enter 前往、Esc 關閉。 */
import { col, nodeColor } from "../canvas/colors";
import { highlight, rankHits, snippet } from "../app/search-rank";
import * as api from "../data/api";
import type { SearchHit } from "../data/types";
import { isLight } from "../theme/apply";
import { $ } from "./dom";
import { toast } from "./toast";
import { t } from "../i18n";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export interface SearchHooks {
  /** 搜尋前先把還沒存的修改寫回，結果才會是最新的 */
  flush(): Promise<void>;
  activeTabId(): string;
  /** 前往某個分頁的某個節點 */
  go(tabId: string, nodeId: string): Promise<void>;
}

let hooks: SearchHooks;
let items: SearchHit[] = [];
let sel = 0;
let seqNo = 0;

export function searchOpen(): boolean {
  return $("searchBox").classList.contains("show");
}

/** 打開搜尋；query：先填好的關鍵字（AI 助手用） */
export async function openSearch(query = ""): Promise<void> {
  $("searchBox").classList.add("show");
  const input = $<HTMLInputElement>("searchInput");
  input.value = query;
  render(query);
  setTimeout(() => input.focus(), 20);
  await hooks.flush();
}

export function closeSearch(): void {
  $("searchBox").classList.remove("show");
  $("searchInput").blur();
}

function render(q: string) {
  const res = $("searchRes");
  if (!q.trim()) {
    res.innerHTML = `<div class="sr-empty">${t("sr.empty")}</div>`;
    return;
  }
  if (!items.length) {
    res.innerHTML = `<div class="sr-empty">${t("sr.none", { q: esc(q) })}</div>`;
    return;
  }
  const light = isLight();
  res.innerHTML = items
    .map((it, i) => {
      const snip = snippet(it.body, q);
      return (
        `<div class="sr-row${i === sel ? " on" : ""}" data-i="${i}">` +
        `<span class="dot" style="background:${col(nodeColor(it), light)}"></span>` +
        `<div class="sr-main"><div class="sr-t">${highlight(it.title || t("common.untitled"), q.trim())}</div>${snip ? `<div class="sr-s">${snip}</div>` : ""}</div>` +
        `<span class="sr-tab">${esc(it.tab_name)}</span></div>`
      );
    })
    .join("");
}

async function run() {
  const q = $<HTMLInputElement>("searchInput").value;
  const my = ++seqNo;
  const hits = q.trim() ? await api.search(q).catch((e: Error) => (toast(e.message), [])) : [];
  if (my !== seqNo) return; // 已經有更新的查詢
  items = rankHits(hits, q, hooks.activeTabId());
  sel = 0;
  render(q);
}

function move(d: number) {
  if (!items.length) return;
  sel = (sel + d + items.length) % items.length;
  $("searchRes").querySelectorAll(".sr-row").forEach((r, i) => r.classList.toggle("on", i === sel));
  $("searchRes").querySelector(".sr-row.on")?.scrollIntoView({ block: "nearest" });
}

function go(i: number) {
  const it = items[i];
  if (!it) return;
  closeSearch();
  hooks.go(it.tab_id, it.node_id).catch((e: Error) => toast(e.message));
}

export function initSearch(h: SearchHooks): void {
  hooks = h;
  const input = $<HTMLInputElement>("searchInput");
  input.addEventListener("input", () => void run());
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "ArrowDown") {
      e.preventDefault();
      move(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      move(-1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(sel);
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeSearch();
    }
  });
  $("searchRes").addEventListener("click", (e) => {
    const r = (e.target as Element).closest<HTMLElement>(".sr-row");
    if (r) go(Number(r.dataset.i));
  });
  $("btnSearch").addEventListener("click", (e) => {
    e.stopPropagation();
    if (searchOpen()) closeSearch();
    else void openSearch();
  });
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (searchOpen() && !(e.target as Element).closest("#searchBox, #btnSearch")) closeSearch();
    },
    true,
  );
}

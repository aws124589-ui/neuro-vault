/**
 * 合併分頁的設定視窗（分頁管理勾選兩個以上的分頁後按「合併分頁」）：
 * 新分頁名稱、要不要移除同樣的節點、合併後怎麼排列；按下後顯示進度（比對、重複、移除、排列、耗時），完成後打開新分頁。
 * 合併本身在 Rust（store/merge.rs）：原本的分頁保留，新分頁放在最後面。排列沿用 AI 排版的「不分群」排法（graph-editor.arrangeNodes）。
 */
import * as api from "../data/api";
import type { Arrange } from "../graph/cluster-layout";
import { type Key, lang, t as tr } from "../i18n";
import { $ } from "./dom";

export type MergeLayout = Arrange | "tree" | "keep";

export interface TabMergeHooks {
  /** 合併前：目前分頁的編輯先存檔 */
  before(): Promise<void>;
  /** 切到新分頁（等它載入完成） */
  open(tabId: string): Promise<void>;
  /** 在目前的分頁重新排列（不分群） */
  arrange(a: Arrange | "tree"): Promise<number>;
  /** 按「完成」：關掉分頁管理 */
  done(): void;
}

/** 排列方式：清單登記，第一個是預設；label 沿用 AI 排版「不分群」的文字 */
const LAYOUTS: { id: MergeLayout; label: Key }[] = [
  { id: "grid", label: "cl.lay.grid" },
  { id: "center", label: "cl.lay.center.n" },
  { id: "spiral", label: "cl.lay.spiral.n" },
  { id: "tree", label: "cl.lay.tree.n" },
  { id: "columns", label: "cl.lay.columns.n" },
  { id: "keep", label: "tmm.keep" },
];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const NAME_MAX = 24;

let hooks: TabMergeHooks;
let tabs: { id: string; name: string }[] = [];
let state: "form" | "busy" | "done" | "error" = "form";
let newTab: string | null = null;

export const tabMergeOpen = () => $("tmmDlg").classList.contains("show");

/** 預設名稱：「A＋B」，放不下時「A 等 3 個」 */
function defaultName(list: { name: string }[]): string {
  const joined = list.map((t) => t.name).join("＋");
  if (joined.length <= NAME_MAX) return joined;
  return tr("tmm.nameMany", { name: list[0].name, n: list.length }).slice(0, NAME_MAX);
}

export function openTabMerge(list: { id: string; name: string }[]): void {
  tabs = list;
  state = "form";
  newTab = null;
  const sep = lang() === "en" ? ", " : "、";
  $("tmmTabs").textContent = tr("tmm.tabs", { n: list.length, names: list.map((t) => t.name).join(sep) });
  $<HTMLInputElement>("tmmName").value = defaultName(list);
  $<HTMLInputElement>("tmmDedupe").checked = true;
  $("tmmLayout").innerHTML = LAYOUTS.map((l, i) => `<label class="cl-pill${i === 0 ? " on" : ""}"><input type="radio" name="tmmLay" value="${l.id}"${i === 0 ? " checked" : ""}>${esc(tr(l.label))}</label>`).join("");
  render();
  $("tmmDlg").classList.add("show");
  setTimeout(() => $<HTMLInputElement>("tmmName").select(), 30);
}

export function closeTabMerge(): void {
  if (state === "busy") return;
  $("tmmDlg").classList.remove("show");
}

function render() {
  const form = state === "form";
  $("tmmForm").hidden = !form;
  $("tmmProg").hidden = form;
  $("tmmCancel").hidden = state === "busy" || state === "done";
  const ok = $<HTMLButtonElement>("tmmOk");
  ok.disabled = state === "busy";
  ok.textContent = tr(state === "done" ? "tmm.done" : state === "error" ? "common.close" : "tmm.go");
}

function step(pct: number, text: string, line?: string) {
  $("tmmBar").style.width = `${Math.round(pct * 100)}%`;
  $("tmmStep").textContent = text;
  if (line) $("tmmLog").insertAdjacentHTML("beforeend", `<div>${esc(line)}</div>`);
}

async function run() {
  const name = $<HTMLInputElement>("tmmName").value.trim().slice(0, NAME_MAX);
  if (!name) return $<HTMLInputElement>("tmmName").focus();
  const dedupe = $<HTMLInputElement>("tmmDedupe").checked;
  const layout = (document.querySelector<HTMLInputElement>('input[name="tmmLay"]:checked')?.value ?? "grid") as MergeLayout;
  state = "busy";
  $("tmmLog").innerHTML = "";
  render();
  const t0 = performance.now();
  try {
    step(0.1, tr("tmm.s.compare"));
    await hooks.before();
    // 之後要重新排列就不帶區塊顏色（排列後對不上）；保留原本位置時一起帶過來
    const r = await api.tabs.merge(
      tabs.map((t) => t.id),
      name,
      dedupe,
      layout === "keep",
    );
    newTab = r.tab.id;
    step(0.5, tr("tmm.s.compare"), tr("tmm.l.compared", { n: r.compared.toLocaleString() }));
    step(0.55, tr("tmm.s.compare"), tr("tmm.l.dups", { n: r.duplicates.toLocaleString() }));
    step(0.6, tr("tmm.s.compare"), dedupe ? tr("tmm.l.removed", { n: r.removed.toLocaleString() }) : tr("tmm.l.kept"));
    for (const s of r.skipped.slice(0, 5)) step(0.6, tr("tmm.s.compare"), "・" + s);
    step(0.7, tr("tmm.s.open"));
    await hooks.open(r.tab.id);
    if (layout !== "keep") {
      step(0.8, tr("tmm.s.arrange"));
      const n = await hooks.arrange(layout);
      step(0.95, tr("tmm.s.arrange"), tr("tmm.l.arranged", { n: n.toLocaleString() }));
    }
    const sec = ((performance.now() - t0) / 1000).toFixed(1);
    step(1, tr("tmm.s.done", { s: sec }), tr("tmm.l.done", { name: r.tab.name, s: sec }));
    state = "done";
  } catch (e) {
    step(1, tr("tmm.s.fail"), (e as Error).message);
    state = newTab ? "done" : "error";
  }
  render();
}

export function initTabMerge(h: TabMergeHooks): void {
  hooks = h;
  $("tmmClose").addEventListener("click", closeTabMerge);
  $("tmmCancel").addEventListener("click", closeTabMerge);
  $("tmmOk").addEventListener("click", () => {
    if (state === "form") void run();
    else if (state === "done") {
      $("tmmDlg").classList.remove("show");
      hooks.done();
    } else if (state === "error") closeTabMerge();
  });
  $("tmmLayout").addEventListener("change", () => {
    document.querySelectorAll<HTMLLabelElement>("#tmmLayout .cl-pill").forEach((l) => l.classList.toggle("on", !!l.querySelector<HTMLInputElement>("input")?.checked));
  });
  // 打字時不觸發畫布與分頁管理的快捷鍵；Enter 開始
  $("tmmDlg").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && state === "form" && (e.target as HTMLElement).id === "tmmName") void run();
    if (e.key !== "Escape") e.stopPropagation();
  });
  $("tmmDlg").addEventListener("pointerdown", (e) => {
    if (e.target === $("tmmDlg")) closeTabMerge();
  });
}

/** 側面板的索引清單：列出目前分頁的所有節點，可排序、點選前往。 */
import { nodeLabel } from "../core/node-label";
import { col, nodeColor } from "../canvas/colors";
import type { GNode } from "../graph/model";
import { tierName } from "../graph/tiers";
import { type Settings, settings } from "../state/settings";
import { isLight } from "../theme/apply";
import { $ } from "./dom";
import { onLangChange, t } from "../i18n";

type SortKey = Settings["sortKey"];
const sort = () => ({ key: settings.get().sortKey, dir: settings.get().sortDir });
const collator = new Intl.Collator("zh-Hant-TW", { numeric: true, sensitivity: "base" });
/** 英數開頭的標題排在中文前面 */
const latinFirst = (s: string) => (/^[\x20-\x7E０-ｚ]/.test(s) ? 0 : 1);

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function orderNodes(nodes: GNode[]): GNode[] {
  const list = nodes.slice();
  const { key, dir } = sort();
  // 建立順序：各種編號（N、C、D）各自從 1 開始，所以看建立時間
  if (key === "id") list.sort((a, b) => dir * (a.data.created_at - b.data.created_at || a.data.seq - b.data.seq));
  else if (key === "az")
    list.sort((a, b) => {
      const ta = a.data.title.trim();
      const tb = b.data.title.trim();
      if (!ta !== !tb) return ta ? -1 : 1; // 沒有標題的排最後
      return dir * (latinFirst(ta) - latinFirst(tb) || collator.compare(ta, tb) || a.data.seq - b.data.seq);
    });
  else list.sort((a, b) => b.deg - a.deg || a.data.created_at - b.data.created_at);
  return list;
}

export function renderIndex(nodes: GNode[], selectedId: string | null, cursorId: string | null = null): void {
  const light = isLight();
  const glow = !light && settings.get().fx;
  $("index").innerHTML = orderNodes(nodes)
    .map((n) => {
      const c = col(nodeColor(n.data), light);
      const badge = n.tier ? `<span class="tier-badge t${n.tier}">${tierName(n.tier)}</span>` : "";
      return (
        `<div class="irow${n.data.id === selectedId ? " sel" : ""}${!selectedId && n.data.id === cursorId ? " cur" : ""}" data-id="${n.data.id}">` +
        `<span class="dot" style="background:${c};box-shadow:0 0 8px ${glow ? c : "transparent"}"></span>` +
        `<span class="tt">${esc(n.data.title || t("common.untitled"))}</span>${badge}` +
        `<span class="id">${nodeLabel(n.data)}</span><span class="deg">${n.deg}</span></div>`
      );
    })
    .join("");
}

function renderSortButtons() {
  const { key, dir } = sort();
  const base: Record<SortKey, string> = { deg: t("sort.deg"), id: t("sort.id"), az: t("sort.az") };
  document.querySelectorAll<HTMLButtonElement>(".sort-btns [data-sort]").forEach((b) => {
    const k = b.dataset.sort as SortKey;
    const on = key === k;
    b.classList.toggle("on", on);
    b.textContent = base[k] + (k !== "deg" && on ? (dir === 1 ? " ↑" : " ↓") : "");
  });
}

/** 把游標所在的列捲到看得見的地方。 */
export function scrollCursorIntoView(): void {
  $("index").querySelector(".irow.cur")?.scrollIntoView({ block: "nearest" });
}

/** pick：點了某一列；resort：排序改變，需要重畫；hover：滑鼠停在哪一列（null 表示離開）。 */
export function initIndexList(pick: (id: string) => void, resort: () => void, hover: (id: string | null) => void): void {
  $("index").addEventListener("mouseover", (e) => {
    hover((e.target as Element).closest<HTMLElement>(".irow")?.dataset.id ?? null);
  });
  $("index").addEventListener("mouseleave", () => hover(null));
  $("index").addEventListener("click", (e) => {
    const row = (e.target as Element).closest<HTMLElement>(".irow");
    if (row?.dataset.id) pick(row.dataset.id);
  });
  document.querySelector(".sort-btns")!.addEventListener("click", (e) => {
    const b = (e.target as Element).closest<HTMLElement>("[data-sort]");
    if (!b) return;
    const k = b.dataset.sort as SortKey;
    const cur = sort();
    if (cur.key === k) {
      if (k !== "deg") settings.set({ sortDir: cur.dir === 1 ? -1 : 1 });
    } else settings.set({ sortKey: k, sortDir: 1 });
    resort();
  });
  // 設定讀入或改變、切換語言時更新按鈕
  settings.subscribe(renderSortButtons);
  onLangChange(renderSortButtons);
  renderSortButtons();
}

/**
 * 分頁管理視窗的清單資料：合併分頁與統計、篩選、排序、格式化（不碰畫面，方便測試）。
 */
import type { Tab, TabStats } from "../data/types";

export interface TabRow {
  id: string;
  name: string;
  /** 在分頁列的順序 */
  position: number;
  /** 鎖定中（看不到內容，沒有統計） */
  locked: boolean;
  /** 有設定保護（鎖定中或解鎖中） */
  protected: boolean;
  created: number;
  /** 沒有統計時（鎖定中）是 null */
  stats: TabStats | null;
}

const collator = new Intl.Collator("zh-Hant-TW", { numeric: true, sensitivity: "base" });
/** 英數開頭的名稱排在中文前面（和索引清單一致） */
const latinFirst = (s: string) => (/^[ -~０-ｚ]/.test(s) ? 0 : 1);
const byName = (a: string, b: string) => latinFirst(a) - latinFirst(b) || collator.compare(a, b);

export type TabSort = "pos" | "name" | "nodes" | "links" | "chars" | "bytes" | "created" | "edited";

/** lockedIds：鎖定中（還沒解鎖）的分頁 */
export function buildRows(tabs: Tab[], stats: TabStats[], lockedIds: Set<string>): TabRow[] {
  const by = new Map(stats.map((s) => [s.id, s]));
  return tabs.map((t, i) => ({
    id: t.id,
    name: t.name,
    position: i,
    locked: lockedIds.has(t.id),
    protected: t.locked,
    created: t.created_at,
    stats: lockedIds.has(t.id) ? null : (by.get(t.id) ?? null),
  }));
}

export function filterTabRows(rows: TabRow[], q: string): TabRow[] {
  const s = q.trim().toLowerCase();
  return s ? rows.filter((r) => r.name.toLowerCase().includes(s)) : rows;
}

const num = (r: TabRow, k: TabSort): number => {
  if (k === "pos") return r.position;
  if (k === "created") return r.created;
  if (k === "edited") return r.stats?.edited_at ?? -1;
  if (k === "name") return 0;
  return r.stats?.[k] ?? -1;
};

/**
 * 排序：位置、名稱預設由小到大，其他（數量、大小、日期）預設由大到小（新的在前）；dir = -1 反過來。
 * 鎖定中的分頁沒有統計，數量類排序時一律排在最後。
 */
export function sortTabRows(rows: TabRow[], k: TabSort, dir: 1 | -1): TabRow[] {
  const asc = k === "pos" || k === "name";
  return [...rows].sort((a, b) => {
    if (!asc && k !== "created" && !!a.stats !== !!b.stats) return a.stats ? -1 : 1;
    const c = k === "name" ? byName(a.name, b.name) : num(a, k) - num(b, k);
    return (asc ? c : -c) * dir || a.position - b.position;
  });
}

/** 位元組 → 1.2 KB 這種寫法 */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** 全部分頁的合計（鎖定中的不算） */
export function totals(rows: TabRow[]): { nodes: number; links: number; chars: number; bytes: number } {
  const t = { nodes: 0, links: 0, chars: 0, bytes: 0 };
  for (const r of rows) if (r.stats) for (const k of ["nodes", "links", "chars", "bytes"] as const) t[k] += r.stats[k];
  return t;
}

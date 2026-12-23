/** 搜尋結果的排序、摘要與標亮（沿用舊版規則）。 */
import type { SearchHit } from "../data/types";

export const MAX_RESULTS = 60;

/**
 * 分數越小越前面：標題完全相符 0、標題開頭 1、標題包含 2、內文 3、只在附件 4；
 * 不在目前分頁的結果加 0.5。同分時依分頁順序。
 */
export function rankHits(hits: SearchHit[], query: string, activeTabId: string): (SearchHit & { score: number })[] {
  const q = query.trim().toLowerCase();
  return hits
    .map((h) => {
      const t = h.title.toLowerCase();
      const score =
        t === q ? 0 : t.startsWith(q) ? 1 : t.includes(q) ? 2 : h.body.toLowerCase().includes(q) ? 3 : 4;
      return { ...h, score: score + (h.tab_id === activeTabId ? 0 : 0.5) };
    })
    .sort((a, b) => a.score - b.score || a.tab_position - b.tab_position || a.seq - b.seq)
    .slice(0, MAX_RESULTS);
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** 把關鍵字用 <mark> 包起來（不分英文大小寫），其餘文字都跳脫。 */
export function highlight(text: string, query: string): string {
  const q = query.toLowerCase();
  if (!q) return esc(text);
  const low = text.toLowerCase();
  let out = "";
  let i = 0;
  let j: number;
  while ((j = low.indexOf(q, i)) >= 0) {
    out += esc(text.slice(i, j)) + "<mark>" + esc(text.slice(j, j + q.length)) + "</mark>";
    i = j + q.length;
  }
  return out + esc(text.slice(i));
}

/** 內文中關鍵字前後的片段（前 16 字、後 34 字），已標亮；內文沒有關鍵字時回傳空字串。 */
export function snippet(body: string, query: string): string {
  const q = query.trim();
  const at = body.toLowerCase().indexOf(q.toLowerCase());
  if (!q || at < 0) return "";
  const start = Math.max(0, at - 16);
  const end = at + q.length + 34;
  return (start ? "…" : "") + highlight(body.slice(start, end).replace(/\s+/g, " "), q) + (end < body.length ? "…" : "");
}

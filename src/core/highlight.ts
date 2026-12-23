/**
 * 螢光筆：把書頁上反白的文字對回內文原文，加上或拿掉 ==文字==。
 * 書頁顯示的是 Markdown 排版後的文字，原文裡同一段字中間可能夾著 * _ ~ ` 這些符號、換行可能是好幾個空白，
 * 所以用「字與字之間允許夾著這些符號」的比對；同樣的字出現好幾次時，用「這是書頁上第幾個」對到原文的第幾個。
 */
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** 字與字之間可能夾著的 Markdown 符號（不含 =，避免跨過已經有的標記） */
const GAP = "[*_~`]*";

/**
 * 反白的範圍兩端是不是包住了整個粗體、斜體這類格式（書頁把反白擴大到整個格式時）：
 * 是的話原文裡的格式符號也要包進標記，才不會變成 ==全蛋**做的== 這種交錯
 */
export interface Edges {
  lead?: boolean;
  trail?: boolean;
}

/** 反白文字的比對樣式；空白（含換行）的長度不計較 */
function pattern(text: string, edges: Edges = {}): string | null {
  const pieces: string[] = [];
  for (const ch of Array.from(text.trim())) {
    if (/\s/.test(ch)) {
      if (pieces[pieces.length - 1] !== "\\s+") pieces.push("\\s+");
    } else pieces.push(escRe(ch));
  }
  return pieces.length ? (edges.lead ? GAP : "") + pieces.join(GAP) + (edges.trail ? GAP : "") : null;
}

/** 反白的文字在原文的位置：第 nth 個（從 0 起）符合的；找不到時回傳 null */
export function findInSource(src: string, text: string, nth: number, edges: Edges = {}): { start: number; end: number } | null {
  const p = pattern(text, edges);
  if (!p) return null;
  let i = 0;
  for (const m of src.matchAll(new RegExp(p, "g"))) {
    if (i++ === nth) return { start: m.index, end: m.index + m[0].length };
  }
  return null;
}

/** 把反白的文字加上螢光筆；對不到原文、或前後緊貼著 = （會變成 ===）時回傳 null */
export function addHighlight(src: string, text: string, nth: number, edges: Edges = {}): string | null {
  const r = findInSource(src, text, nth, edges);
  if (!r || src[r.start - 1] === "=" || src[r.end] === "=") return null;
  return `${src.slice(0, r.start)}==${src.slice(r.start, r.end)}==${src.slice(r.end)}`;
}

/** 拿掉第 nth 個內容是 text 的螢光筆；找不到時回傳 null */
export function removeHighlight(src: string, text: string, nth: number): string | null {
  const p = pattern(text);
  if (!p) return null;
  let i = 0;
  for (const m of src.matchAll(new RegExp(`==(${GAP}${p}${GAP})==`, "g"))) {
    if (i++ !== nth) continue;
    return src.slice(0, m.index) + m[1] + src.slice(m.index + m[0].length);
  }
  return null;
}

/** text 在 hay 裡出現幾次（不重疊）：反白的字在書頁上是第幾個 */
export function countIn(hay: string, text: string): number {
  if (!text) return 0;
  let n = 0;
  for (let i = hay.indexOf(text); i !== -1; i = hay.indexOf(text, i + text.length)) n++;
  return n;
}

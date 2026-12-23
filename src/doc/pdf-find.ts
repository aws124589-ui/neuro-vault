/**
 * 在 PDF 某一頁的文字片段裡找出摘錄的位置（內建檢視器用來標亮出處的原文）。
 * 比對時先做 NFKC 正規化，並忽略空白與引號，和文件分析確認摘錄時的規則相同（見 pipeline.ts 的 locateQuote）。
 */

/** 一段摘錄在第 item 個文字片段裡涵蓋的字元範圍 [from, to) */
export interface Hit {
  item: number;
  from: number;
  to: number;
}

const SKIP = /[\s「」『』“”"'‘’]/;

export function squashQuote(quote: string): string {
  return [...quote.normalize("NFKC")]
    .filter((ch) => !SKIP.test(ch))
    .join("")
    .replace(/^[，。、；：,.;:…]+|[，。、；：,.;:…]+$/g, "");
}

/** 找不到時回傳空陣列。 */
export function findQuote(items: string[], quote: string): Hit[] {
  const q = squashQuote(quote);
  if (q.length < 4) return [];
  let flat = "";
  const at: { item: number; ch: number }[] = [];
  items.forEach((s, item) => {
    // 以字串索引計（和 pdf.js 片段的寬度比例一致）
    for (let ch = 0; ch < s.length; ch++) {
      // 有些 PDF 用康熙部首等相容字元（⾃、⼀），正規化後才對得上一般的字
      for (const c of s[ch].normalize("NFKC")) {
        if (SKIP.test(c)) continue;
        flat += c;
        at.push({ item, ch });
      }
    }
  });
  const i = flat.indexOf(q);
  if (i < 0) return [];
  const hits: Hit[] = [];
  for (let k = i; k < i + q.length; k++) {
    const p = at[k];
    const last = hits[hits.length - 1];
    if (last && last.item === p.item) last.to = p.ch + 1;
    else hits.push({ item: p.item, from: p.ch, to: p.ch + 1 });
  }
  return hits;
}

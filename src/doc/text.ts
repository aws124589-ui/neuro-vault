/**
 * 文字檔解碼：有 BOM 就照 BOM；否則先試 UTF-8（嚴格），失敗再試 Big5 與 GB18030，
 * 取替換字元（�）最少的結果（沿用舊版）。
 */
export function decodeText(u: Uint8Array): string {
  if (u[0] === 0xef && u[1] === 0xbb && u[2] === 0xbf) return new TextDecoder("utf-8").decode(u.subarray(3));
  if (u[0] === 0xff && u[1] === 0xfe) return new TextDecoder("utf-16le").decode(u.subarray(2));
  if (u[0] === 0xfe && u[1] === 0xff) return new TextDecoder("utf-16be").decode(u.subarray(2));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(u);
  } catch {
    // 不是 UTF-8，往下試
  }
  let best = "";
  let bad = Infinity;
  for (const enc of ["big5", "gb18030"]) {
    try {
      const t = new TextDecoder(enc).decode(u);
      const c = (t.match(/�/g) ?? []).length;
      if (c < bad) {
        bad = c;
        best = t;
      }
    } catch {
      // 這個環境不支援此編碼
    }
  }
  return best || new TextDecoder("utf-8").decode(u);
}

/**
 * 讀 Excel（.xlsx）：每個工作表轉成一段文字，一列一行、儲存格用「 | 」隔開（給 AI 看的表格）。
 * 只取儲存格的值（公式取算好的結果）；日期格式的數字轉成日期；隱藏的工作表略過。
 * xlsx 是 zip 裡的 XML：xl/workbook.xml（工作表清單）、xl/_rels/workbook.xml.rels（工作表檔名）、
 * xl/sharedStrings.xml（共用文字）、xl/styles.xml（數字格式，判斷日期）、xl/worksheets/sheetN.xml。
 */

export interface Sheet {
  /** 活頁簿裡的第幾個工作表（從 1 開始，隱藏的也算；出處 loc_kind = sheet 用這個） */
  n: number;
  name: string;
  rows: string[][];
}

const dec = (b: Uint8Array | undefined) => (b ? new TextDecoder("utf-8").decode(b) : "");
const xml = (s: string) => new DOMParser().parseFromString(s, "application/xml");
/** 不管命名空間前綴（x:sheet、sheet 都算；用 localName 比對，測試環境 happy-dom 也能用） */
const tags = (n: Document | Element, name: string) => Array.from(n.getElementsByTagName("*")).filter((e) => e.localName === name);
const texts = (n: Element) =>
  tags(n, "t")
    // 注音、拼音標示（rPh）裡的字不算
    .filter((t) => !t.parentElement || t.parentElement.localName !== "rPh")
    .map((t) => t.textContent ?? "")
    .join("");

/** 欄位字母 → 從 0 開始的欄號（A → 0、AA → 26） */
export function colIndex(ref: string): number {
  const letters = /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() ?? "";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** 內建的日期、時間格式（numFmtId） */
const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

/** 自訂格式字串像不像日期（去掉引號裡的字與 [紅色] 這類標記後，有 y、m、d、h） */
export function isDateFormat(code: string): boolean {
  const s = code.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "").replace(/\\./g, "");
  return /[ymdh]/i.test(s) && !/^general$/i.test(s.trim());
}

/** Excel 的日期序號 → 文字（1900 系統；有時間時加上時:分） */
export function serialToDate(v: number, date1904 = false): string {
  const ms = Math.round((v - (date1904 ? -1462 : 25569)) * 86400000);
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return String(v);
  const p = (n: number) => String(n).padStart(2, "0");
  const day = `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
  const frac = v - Math.floor(v);
  return frac > 1e-9 ? `${day} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}` : day;
}

/** 數字顯示：去掉浮點誤差（0.1+0.2 這種），整數照原樣 */
const num = (s: string) => {
  const v = Number(s);
  return Number.isFinite(v) ? String(Number(v.toPrecision(15))) : s;
};

/** 解析 xlsx 解壓後的檔案（路徑 → 內容） */
export function parseXlsx(files: Record<string, Uint8Array>): Sheet[] {
  const wb = xml(dec(files["xl/workbook.xml"]));
  const date1904 = tags(wb, "workbookPr").some((e) => /^(1|true)$/.test(e.getAttribute("date1904") ?? ""));
  const rels = new Map<string, string>();
  for (const r of tags(xml(dec(files["xl/_rels/workbook.xml.rels"])), "Relationship")) {
    const target = (r.getAttribute("Target") ?? "").replace(/^\//, "");
    rels.set(r.getAttribute("Id") ?? "", target.startsWith("xl/") ? target : `xl/${target}`);
  }
  const shared = files["xl/sharedStrings.xml"] ? tags(xml(dec(files["xl/sharedStrings.xml"])), "si").map(texts) : [];
  // 每個樣式（cellXfs 的順序）是不是日期格式
  const dateStyle: boolean[] = [];
  if (files["xl/styles.xml"]) {
    const st = xml(dec(files["xl/styles.xml"]));
    const custom = new Map(tags(st, "numFmt").map((f) => [Number(f.getAttribute("numFmtId")), f.getAttribute("formatCode") ?? ""]));
    const xfs = tags(st, "cellXfs")[0];
    for (const xf of xfs ? tags(xfs, "xf") : []) {
      const id = Number(xf.getAttribute("numFmtId") ?? 0);
      dateStyle.push(DATE_IDS.has(id) || (custom.has(id) && isDateFormat(custom.get(id)!)));
    }
  }
  const out: Sheet[] = [];
  for (const [i, s] of tags(wb, "sheet").entries()) {
    if ((s.getAttribute("state") ?? "visible") !== "visible") continue;
    const rid = s.getAttribute("r:id") ?? Array.from(s.attributes).find((a) => a.localName === "id")?.value ?? "";
    const path = rels.get(rid);
    const body = path ? files[path] : undefined;
    if (!body) continue;
    const rows: string[][] = [];
    for (const row of tags(xml(dec(body)), "row")) {
      const cells: string[] = [];
      let next = 0;
      for (const c of tags(row, "c")) {
        const ref = c.getAttribute("r");
        const col = ref ? colIndex(ref) : next;
        next = col + 1;
        const t = c.getAttribute("t") ?? "n";
        const v = tags(c, "v")[0]?.textContent ?? "";
        let val: string;
        if (t === "s") val = shared[Number(v)] ?? "";
        else if (t === "inlineStr") val = tags(c, "is")[0] ? texts(tags(c, "is")[0]) : "";
        else if (t === "b") val = v === "1" ? "TRUE" : v === "0" ? "FALSE" : v;
        else if (t === "str" || t === "e") val = v;
        else if (v && dateStyle[Number(c.getAttribute("s") ?? 0)]) val = serialToDate(Number(v), date1904);
        else val = v ? num(v) : "";
        cells[col] = val.replace(/\s*\n\s*/g, " ").trim();
      }
      // 補上中間空的欄、去掉後面空的欄；整列空的不要
      const full = Array.from(cells, (x) => x ?? "");
      while (full.length && !full[full.length - 1]) full.pop();
      if (full.length) rows.push(full);
    }
    out.push({ n: i + 1, name: s.getAttribute("name") ?? `Sheet${i + 1}`, rows });
  }
  return out;
}

/** 工作表 → 給 AI 看的文字（一列一行、儲存格用「 | 」隔開；空的儲存格留空） */
export const sheetText = (s: Sheet) => s.rows.map((r) => r.join(" | ")).join("\n");

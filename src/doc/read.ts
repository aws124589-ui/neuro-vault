/**
 * 讀取要分析的文件，拆成帶位置的文字單元（PDF 每頁一個、PPT 每張投影片一個），
 * 或是給視覺模型看的圖片（圖片檔、掃描版 PDF）。
 */
import { unzipSync } from "fflate";
import { UserError } from "./errors";
import { decodeText } from "./text";
import { closePdf, loadPdf, renderPdfPages } from "./pdf";
import { parseXlsx, sheetText } from "./xlsx";
import { t as tr } from "../i18n";

export interface Unit {
  /** message：對話整理時，一則訊息是一個單位（n 是訊息的 seq） */
  loc_kind: "page" | "slide" | "sheet" | "message" | "none";
  n: number | null;
  text: string;
}

export interface ImageUnit {
  loc_kind: "page" | "none";
  n: number | null;
  /** base64 JPEG（不含 data: 前綴） */
  b64: string;
}

export type DocSource =
  | {
      kind: "text";
      units: Unit[];
      pageCount: number | null;
      mime: string;
      scanned: boolean;
      pdfBytes?: ArrayBuffer;
      /** 以圖片為主的頁（字很少、檔案平均每頁又很大，見 picturePages）；只有 PDF 有 */
      pictures?: number[];
      /** 圖片頁轉成的圖片（withPictures 之後才有），和文字一起分析 */
      images?: ImageUnit[];
    }
  | { kind: "images"; images: ImageUnit[]; pageCount: number | null; mime: string };

/**
 * 頁數範圍（使用者填的「10-30」「1-5, 8」「20-」）：每段是 [起, 迄]，迄是 null 表示到最後一頁。
 * null 表示全部頁。只用在有頁的檔案（PDF 的頁、簡報的投影片、Excel 的工作表）。
 */
export type PageRange = [number, number | null][] | null;

/** 解析頁數範圍；空白是全部頁（null），寫法不對時回傳 "bad"。 */
export function parsePageRange(s: string): PageRange | "bad" {
  const parts = s
    .replace(/[～~–—]/g, "-")
    .replace(/[，、]/g, ",")
    .split(",")
    .map((x) => x.replace(/\s/g, ""))
    .filter(Boolean);
  if (!parts.length) return null;
  const out: [number, number | null][] = [];
  for (const p of parts) {
    const m = /^(\d+)(?:(-)(\d*))?$/.exec(p);
    if (!m) return "bad";
    const a = Number(m[1]);
    const b = m[2] ? (m[3] ? Number(m[3]) : null) : a;
    if (a < 1 || (b != null && b < a)) return "bad";
    out.push([a, b]);
  }
  return out;
}

export const inRange = (r: PageRange, n: number) => !r || r.some(([a, b]) => n >= a && (b == null || n <= b));

/** 範圍裡的頁（1 起算，由小到大）；total 是總頁數 */
export const pagesIn = (r: PageRange, total: number) => Array.from({ length: total }, (_, i) => i + 1).filter((n) => inRange(r, n));

/** 要給模型看的頁數達到這個數字時，提醒可能很慢 */
export const SLOW_PAGES = 20;
/** 平均每頁超過這個大小算圖片很大（高解析度掃描），頁數不多也提醒 */
export const HEAVY_PAGE_BYTES = 400 * 1024;

/**
 * 掃描版 PDF 轉圖片給模型看會不會很慢：用要看的頁數和檔案大小判斷（每頁一次 AI 呼叫，本機看一張圖常要幾十秒）。
 * 不設硬上限，只提醒；使用者可以在設定限制頁數或填頁數範圍。
 */
export function slowScan(fileBytes: number, totalPages: number, pages: number): boolean {
  if (pages >= SLOW_PAGES) return true;
  return pages >= 8 && totalPages > 0 && fileBytes / totalPages >= HEAVY_PAGE_BYTES;
}

const MIME: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  html: "text/html",
  htm: "text/html",
  md: "text/markdown",
  markdown: "text/markdown",
  csv: "text/csv",
  json: "application/json",
};

export const extOf = (name: string) => (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? "").toLowerCase();

/** 把 XML 裡每個段落（w:p、a:p）的文字串起來。 */
function xmlParas(bytes: Uint8Array): string[] {
  const doc = new DOMParser().parseFromString(new TextDecoder("utf-8").decode(bytes), "application/xml");
  const out: string[] = [];
  for (const p of Array.from(doc.getElementsByTagNameNS("*", "p"))) {
    const s = Array.from(p.getElementsByTagNameNS("*", "t"))
      .map((t) => t.textContent ?? "")
      .join("");
    if (s.trim()) out.push(s);
  }
  return out;
}

function unzip(bytes: Uint8Array, want: (name: string) => boolean): Record<string, Uint8Array> {
  try {
    return unzipSync(bytes, { filter: (f) => want(f.name) });
  } catch {
    throw new UserError(tr("doc.e.zip"), tr("doc.e.zip.tip"));
  }
}

async function imageToB64(blob: Blob): Promise<string> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(blob);
  } catch {
    throw new UserError(tr("doc.e.image"));
  }
  const sc = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const cv = document.createElement("canvas");
  cv.width = Math.round(bmp.width * sc);
  cv.height = Math.round(bmp.height * sc);
  const c = cv.getContext("2d")!;
  c.fillStyle = "#fff";
  c.fillRect(0, 0, cv.width, cv.height);
  c.drawImage(bmp, 0, 0, cv.width, cv.height);
  return cv.toDataURL("image/jpeg", 0.85).split(",")[1];
}

/** range：只讀範圍裡的頁（PDF）、投影片（pptx）或工作表（xlsx），其他格式不看；範圍裡沒有任何頁時丟出錯誤。 */
export async function readDocument(name: string, bytes: ArrayBuffer, step: (text: string) => void, range: PageRange = null): Promise<DocSource> {
  const ext = extOf(name);
  const mime = MIME[ext] ?? "text/plain";
  if (/^(doc|xls|ppt|rtf|odt|pages|hwp)$/.test(ext)) throw new UserError(tr("doc.e.format", { ext }), tr("doc.e.format.old"));
  if (/^(xlsm|zip|rar|7z|exe|mp3|mp4|mov)$/.test(ext)) throw new UserError(tr("doc.e.format", { ext }), tr("doc.e.format.other"));
  const u8 = new Uint8Array(bytes);

  if (/^(png|jpe?g|webp)$/.test(ext)) {
    return { kind: "images", images: [{ loc_kind: "none", n: null, b64: await imageToB64(new Blob([u8], { type: mime })) }], pageCount: null, mime };
  }
  if (ext === "pdf") {
    step(tr("doc.readPdf"));
    // pdf.js 會把傳入的 ArrayBuffer 轉移給 worker，所以先留一份給之後轉圖片用
    const keep = bytes.slice(0);
    const pdf = await loadPdf(bytes);
    const units: Unit[] = [];
    const want = pagesIn(range, pdf.numPages);
    if (!want.length) {
      await closePdf(pdf);
      throw new UserError(tr("doc.range.none", { n: pdf.numPages }));
    }
    for (const i of want) {
      step(tr("doc.readPdfPage", { i, n: pdf.numPages }));
      const tc = await (await pdf.getPage(i)).getTextContent();
      let s = "";
      for (const it of tc.items) if ("str" in it) s += it.str + (it.hasEOL ? "\n" : "");
      // 康熙部首等相容字元轉回一般中文字
      s = s.replace(/[⺀-⿟]/g, (ch) => ch.normalize("NFKC"));
      units.push({ loc_kind: "page", n: i, text: s.replace(/[ \t]+\n/g, "\n").trim() });
    }
    const chars = units.reduce((a, u) => a + u.text.replace(/\s/g, "").length, 0);
    const pageCount = pdf.numPages;
    await closePdf(pdf);
    const scanned = chars < units.length * 25;
    return { kind: "text", units, pageCount, mime, scanned, pdfBytes: keep, pictures: scanned ? [] : picturePages(units, keep.byteLength, pageCount) };
  }
  if (ext === "docx") {
    const files = unzip(u8, (n) => n === "word/document.xml");
    if (!files["word/document.xml"]) throw new UserError(tr("doc.e.word"));
    return { kind: "text", units: [{ loc_kind: "none", n: null, text: xmlParas(files["word/document.xml"]).join("\n") }], pageCount: null, mime, scanned: false };
  }
  if (ext === "xlsx") {
    const files = unzip(u8, (n) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/.test(n));
    if (!files["xl/workbook.xml"]) throw new UserError(tr("doc.e.xlsx"));
    const sheets = parseXlsx(files);
    const units = sheets
      .filter((s) => s.rows.length && inRange(range, s.n))
      .map((s): Unit => ({ loc_kind: "sheet", n: s.n, text: `【${s.name}】\n${sheetText(s)}` }));
    if (!units.length) throw new UserError(sheets.some((s) => s.rows.length) ? tr("doc.range.noSheet", { n: sheets.length }) : tr("doc.e.xlsxEmpty"));
    return { kind: "text", units, pageCount: sheets.length, mime, scanned: false };
  }
  if (ext === "pptx") {
    const files = unzip(u8, (n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
    const names = Object.keys(files).sort((a, b) => Number(/(\d+)\.xml$/.exec(a)![1]) - Number(/(\d+)\.xml$/.exec(b)![1]));
    if (!names.length) throw new UserError(tr("doc.e.pptx"));
    const slides = names
      .map((n) => ({ loc_kind: "slide" as const, n: Number(/(\d+)\.xml$/.exec(n)![1]), text: xmlParas(files[n]).join("\n") }))
      .filter((u) => inRange(range, u.n));
    if (!slides.length) throw new UserError(tr("doc.range.noSlide", { n: names.length }));
    return {
      kind: "text",
      units: slides,
      pageCount: names.length,
      mime,
      scanned: false,
    };
  }
  let text = decodeText(u8);
  if (/^html?$/.test(ext)) {
    const d = new DOMParser().parseFromString(text, "text/html");
    d.querySelectorAll("script,style,noscript").forEach((x) => x.remove());
    text = d.body?.innerText || d.body?.textContent || "";
  }
  if (text.includes("\u0000")) throw new UserError(tr("doc.e.binary"));
  return { kind: "text", units: [{ loc_kind: "none", n: null, text }], pageCount: null, mime, scanned: false };
}

/** 一頁的字少於這個數字（不算空白），而且檔案平均每頁很大時，算是以圖片為主的頁 */
export const PICTURE_TEXT = 200;
/** 檔案平均每頁超過這個大小，才去找以圖片為主的頁（一般文字 PDF 每頁只有幾十 KB） */
export const PICTURE_AVG_BYTES = 100 * 1024;

/**
 * 有文字的 PDF 裡以圖片為主的頁（照片、圖表、廣告、圖解）：用檔案大小和頁數判斷圖片多寡，
 * 檔案平均每頁很大時，字很少的頁就是圖片頁。這些頁的內容在圖裡，只讀文字會漏掉。
 * （逐頁檢查 PDF 裡的圖片物件太慢：70 頁要 19 秒，所以用大小判斷。）
 */
export function picturePages(units: Unit[], fileBytes: number, totalPages: number): number[] {
  if (!totalPages || fileBytes / totalPages < PICTURE_AVG_BYTES) return [];
  return units.filter((u) => u.n != null && u.text.replace(/\s/g, "").length < PICTURE_TEXT).map((u) => u.n!);
}

export interface ScanOptions {
  /** 最多轉幾頁（設定 → AI 模型的「PDF 轉圖片」；0 是全部） */
  cap: number;
  /** 提醒可能很慢時接在後面的建議（文件分析：填頁數範圍；其他地方：到設定限制頁數） */
  tip: string;
}

/** 掃描版 PDF 要轉成圖片的頁：readDocument 讀到的頁（已套用頁數範圍），設定有限制時取前面幾頁 */
export const scanPages = (src: Extract<DocSource, { kind: "text" }>, cap: number) => {
  const all = src.units.map((u) => u.n).filter((n): n is number => n != null);
  return { all, pages: cap > 0 ? all.slice(0, cap) : all };
};

/** 要轉成圖片的頁：設定有限制時取前面幾頁，頁數多或檔案大時提醒可能很慢 */
async function render(src: Extract<DocSource, { kind: "text" }>, all: number[], step: (t: string) => void, warn: (t: string) => void, o: ScanOptions, limitKey: "doc.scanLimit" | "doc.pictureLimit") {
  const pages = o.cap > 0 ? all.slice(0, o.cap) : all;
  if (pages.length < all.length) warn(tr(limitKey, { total: all.length, n: pages.length }));
  const size = src.pdfBytes!.byteLength;
  const total = src.pageCount ?? pages.length;
  if (slowScan(size, total, pages.length)) {
    warn(tr("doc.scanSlow", { n: pages.length, mb: (size / 1048576).toFixed(1), kb: Math.round(size / 1024 / Math.max(1, total)) }) + o.tip);
  }
  const pdf = await loadPdf(src.pdfBytes!.slice(0));
  const images = await renderPdfPages(pdf, pages, (p, k) => step(tr("doc.toImage", { i: k, n: pages.length, p })));
  await closePdf(pdf);
  return images.map((b64, i): ImageUnit => ({ loc_kind: "page", n: pages[i], b64 }));
}

/**
 * 有文字的 PDF：以圖片為主的頁另外轉成圖片，和文字一起分析（文字照樣讀，圖片頁再給看圖的模型看一次）。
 * 呼叫端要先確認模型支援視覺；沒有圖片頁時原樣回傳。
 */
export async function withPictures(src: Extract<DocSource, { kind: "text" }>, step: (t: string) => void, warn: (t: string) => void, o: ScanOptions): Promise<DocSource> {
  if (!src.pictures?.length || !src.pdfBytes) return src;
  return { ...src, images: await render(src, src.pictures, step, warn, o, "doc.pictureLimit") };
}

/**
 * 掃描版 PDF：讀到的頁轉成圖片給視覺模型辨識。
 * 不設硬上限；頁數多或檔案大時用 warn 提醒可能很慢，設定有限制頁數時只轉前面幾頁並註明。
 */
export async function scannedToImages(src: Extract<DocSource, { kind: "text" }>, step: (t: string) => void, warn: (t: string) => void, o: ScanOptions): Promise<DocSource> {
  const images = await render(src, scanPages(src, 0).all, step, warn, o, "doc.scanLimit");
  return { kind: "images", images, pageCount: src.pageCount, mime: src.mime };
}

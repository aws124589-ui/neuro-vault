/**
 * 內建 PDF 檢視器：開啟來源檔案並直接跳到指定頁（出處、附件的頁碼連結都用它）。
 * 出處有原文摘錄時，會在頁面上找出那段文字並標亮。
 * 檔案由 Rust 依來源 id 讀出，前端不能指定任意路徑。
 */
import { type PDFDocumentProxy, Util } from "pdfjs-dist";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import * as api from "../data/api";
import { closePdf, loadPdf, renderPage } from "../doc/pdf";
import { type Hit, findQuote } from "../doc/pdf-find";
import { $ } from "./dom";
import { toast } from "./toast";
import { t } from "../i18n";

let pdf: PDFDocumentProxy | null = null;
let page = 1;
/** null 表示符合寬度 */
let zoom: number | null = null;
let rendering = Promise.resolve();
/** 要標亮的原文：在第幾頁、第幾個文字片段的哪些字 */
let mark: { page: number; items: TextItem[]; hits: Hit[] } | null = null;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export interface OpenOptions {
  /** 頁碼範圍的終點（出處是 p.3–5 時為 5） */
  end?: number | null;
  /** 原文摘錄 */
  quote?: string;
}

export function pdfViewerOpen(): boolean {
  return $("pdfView").classList.contains("show");
}

export async function closePdfViewer(): Promise<void> {
  $("pdfView").classList.remove("show");
  $("pdfHl").innerHTML = "";
  mark = null;
  if (pdf) await closePdf(pdf);
  pdf = null;
}

async function textItems(doc: PDFDocumentProxy, n: number): Promise<TextItem[]> {
  const tc = await (await doc.getPage(n)).getTextContent();
  return tc.items.filter((it): it is TextItem => "str" in it);
}

/** 在出處的頁碼範圍內找摘錄（找不到時再往前後各多找一頁）；沒有頁碼時找前 60 頁。 */
async function locate(doc: PDFDocumentProxy, quote: string, start: number | null, end: number | null) {
  const pages: number[] = [];
  if (start == null) for (let i = 1; i <= Math.min(doc.numPages, 60); i++) pages.push(i);
  else {
    for (let i = start; i <= (end ?? start); i++) pages.push(i);
    pages.push(start - 1, (end ?? start) + 1);
  }
  for (const n of pages) {
    if (n < 1 || n > doc.numPages) continue;
    const items = await textItems(doc, n);
    const hits = findQuote(
      items.map((it) => it.str),
      quote,
    );
    if (hits.length) return { page: n, items, hits };
  }
  return null;
}

function showQuote(quote: string | undefined, found: boolean, at: number | null) {
  const box = $("pdfQuote");
  box.classList.toggle("show", !!quote);
  box.classList.toggle("miss", !found);
  if (!quote) return;
  box.innerHTML = found
    ? t("pdf.quote", { q: esc(quote) })
    : `${t("pdf.quote", { q: esc(quote) })}<br>${at ? t("pdf.notFoundPage", { p: at }) : t("pdf.notFound")}`;
}

/** 開啟來源並跳到第 atPage 頁；有摘錄時跳到摘錄所在的頁並標亮。 */
export async function openPdf(sourceId: string, title: string, atPage: number | null, opt: OpenOptions = {}): Promise<void> {
  $("pdfTitle").textContent = title;
  $("pdfPageInfo").textContent = t("pdf.loading");
  $("pdfHl").innerHTML = "";
  showQuote(undefined, true, null);
  $("pdfView").classList.add("show");
  try {
    const bytes = await api.sources.read(sourceId);
    if (pdf) await closePdf(pdf);
    mark = null;
    pdf = await loadPdf(bytes);
    zoom = null;
    const quote = opt.quote?.trim();
    if (quote) {
      mark = await locate(pdf, quote, atPage, opt.end ?? null);
      showQuote(quote, !!mark, atPage);
    }
    await go(mark?.page ?? atPage ?? 1);
  } catch (e) {
    await closePdfViewer();
    toast((e as Error).message);
  }
}

/** 量字寬用（中英數混排時，字元數比例會對不準位置） */
const meter = document.createElement("canvas").getContext("2d")!;
meter.font = "100px sans-serif";
const textW = (s: string) => meter.measureText(s).width;

/** 在畫好的頁面上蓋出摘錄的標亮框，回傳最上方的位置（CSS px）。 */
function drawMark(vp: { transform: number[]; scale: number }): number | null {
  const hl = $("pdfHl");
  hl.innerHTML = "";
  if (!mark || mark.page !== page) return null;
  let top: number | null = null;
  for (const h of mark.hits) {
    const it = mark.items[h.item];
    if (!it?.str.length) continue;
    const tx = Util.transform(vp.transform, it.transform);
    const fh = Math.hypot(tx[2], tx[3]);
    const w = it.width * vp.scale;
    const el = document.createElement("i");
    const y = tx[5] - fh * 0.9;
    const full = textW(it.str) || 1;
    const x0 = (w * textW(it.str.slice(0, h.from))) / full;
    const x1 = (w * textW(it.str.slice(0, h.to))) / full;
    el.style.left = `${tx[4] + x0}px`;
    el.style.top = `${y}px`;
    el.style.width = `${Math.max(2, x1 - x0)}px`;
    el.style.height = `${fh * 1.15}px`;
    hl.appendChild(el);
    top = top == null ? y : Math.min(top, y);
  }
  return top;
}

async function go(n: number) {
  if (!pdf) return;
  page = Math.max(1, Math.min(pdf.numPages, Math.round(n) || 1));
  $<HTMLInputElement>("pdfPage").value = String(page);
  $("pdfPageInfo").textContent = ` / ${pdf.numPages}`;
  const doc = pdf;
  const p = page;
  // 依序畫，避免連按換頁時兩次繪製搶同一個 canvas
  rendering = rendering.then(async () => {
    if (doc !== pdf) return;
    const pg = await doc.getPage(p);
    const box = $("pdfScroll");
    // 扣掉左右留白與垂直捲軸，避免出現水平捲軸
    const fit = (box.clientWidth - 52) / pg.getViewport({ scale: 1 }).width;
    const css = zoom ?? fit;
    const dpr = window.devicePixelRatio || 1;
    const cv = $<HTMLCanvasElement>("pdfCanvas");
    await renderPage(doc, p, cv, css * dpr);
    cv.style.width = `${cv.width / dpr}px`;
    const top = drawMark(pg.getViewport({ scale: css }));
    box.scrollTop = top == null ? 0 : Math.max(0, $("pdfPageBox").offsetTop + top - 120);
    $("pdfZoom").textContent = `${Math.round(css * 100)}%`;
  });
  await rendering.catch((e: Error) => toast(e.message));
}

export function initPdfViewer(): void {
  const btn = (id: string, fn: () => void) => $(id).addEventListener("click", fn);
  btn("pdfClose", () => void closePdfViewer());
  btn("pdfPrev", () => void go(page - 1));
  btn("pdfNext", () => void go(page + 1));
  btn("pdfZoomIn", () => {
    zoom = Math.min(4, (zoom ?? 1) * 1.25);
    void go(page);
  });
  btn("pdfZoomOut", () => {
    zoom = Math.max(0.25, (zoom ?? 1) / 1.25);
    void go(page);
  });
  btn("pdfFit", () => {
    zoom = null;
    void go(page);
  });
  $<HTMLInputElement>("pdfPage").addEventListener("change", (e) => void go(Number((e.target as HTMLInputElement).value)));
  window.addEventListener(
    "keydown",
    (e) => {
      if (!pdfViewerOpen()) return;
      if ((e.target as HTMLElement).id === "pdfPage" && e.key !== "Escape") return;
      e.stopImmediatePropagation();
      if (e.key === "Escape") void closePdfViewer();
      else if (e.key === "ArrowLeft" || e.key === "PageUp") void go(page - 1);
      else if (e.key === "ArrowRight" || e.key === "PageDown") void go(page + 1);
      else return;
      e.preventDefault();
    },
    true,
  );
}

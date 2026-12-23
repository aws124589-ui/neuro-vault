/**
 * pdf.js 的載入設定（文件分析與內建 PDF 檢視器共用）。
 * 資源檔由 scripts/copy-pdfjs-assets.mjs 複製到 public/pdfjs/，全部離線可用。
 */
import { GlobalWorkerOptions, type PDFDocumentProxy, PasswordException, getDocument } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { UserError } from "./errors";
import { t as tr } from "../i18n";

GlobalWorkerOptions.workerSrc = workerUrl;

/** 每份文件對應的載入工作（pdf.js 6 要透過它釋放資源） */
const tasks = new WeakMap<PDFDocumentProxy, { destroy(): Promise<void> }>();

/** 用完之後釋放 worker 裡的資源。 */
export async function closePdf(pdf: PDFDocumentProxy): Promise<void> {
  await tasks.get(pdf)?.destroy();
}

export async function loadPdf(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  try {
    const task = getDocument({
      data: new Uint8Array(data),
      cMapUrl: "/pdfjs/cmaps/",
      cMapPacked: true,
      standardFontDataUrl: "/pdfjs/standard_fonts/",
      wasmUrl: "/pdfjs/wasm/",
      iccUrl: "/pdfjs/iccs/",
    });
    const pdf = await task.promise;
    tasks.set(pdf, task);
    return pdf;
  } catch (e) {
    if (e instanceof PasswordException) throw new UserError(tr("doc.e.pdfPw"), tr("doc.e.pdfPw.tip"));
    throw new UserError(tr("doc.e.pdf", { err: (e as Error).message || tr("doc.e.pdf.broken") }));
  }
}

/** 把一頁畫到 canvas 上（scale 1 = 72 dpi）。 */
export async function renderPage(pdf: PDFDocumentProxy, n: number, canvas: HTMLCanvasElement, scale: number): Promise<void> {
  const page = await pdf.getPage(n);
  const vp = page.getViewport({ scale });
  canvas.width = Math.round(vp.width);
  canvas.height = Math.round(vp.height);
  const c = canvas.getContext("2d")!;
  c.fillStyle = "#fff";
  c.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: c, viewport: vp }).promise;
}

/** 指定的頁轉成 JPEG（長邊最多 1600 px），給視覺模型辨識掃描檔。progress(頁碼, 第幾張) */
export async function renderPdfPages(pdf: PDFDocumentProxy, pages: number[], progress: (page: number, k: number) => void): Promise<string[]> {
  const out: string[] = [];
  for (const [k, i] of pages.entries()) {
    progress(i, k + 1);
    const v1 = (await pdf.getPage(i)).getViewport({ scale: 1 });
    const cv = document.createElement("canvas");
    await renderPage(pdf, i, cv, Math.min(2.5, 1600 / Math.max(v1.width, v1.height)));
    out.push(cv.toDataURL("image/jpeg", 0.85).split(",")[1]);
  }
  return out;
}

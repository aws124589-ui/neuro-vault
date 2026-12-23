/**
 * 把檔案變成給 AI 參考的內容（對話附檔、文件節點）。
 * 抽出的文字只是快取，不存進知識庫（規格 §0-1）；同一個檔案在這次執行期間只讀一次。
 * 圖片與掃描版 PDF 轉成圖片，給支援視覺的模型看。
 */
import { readDocument, scannedToImages, withPictures } from "./read";
import { pageMark } from "./pipeline";

export interface FileText {
  /** 文字內容（PDF、投影片帶〔p.N〕標記） */
  text: string;
  /** 沒有文字時改給模型看的圖片（base64 JPEG） */
  images: string[];
}

const cache = new Map<string, Promise<FileText>>();

export interface ExtractOptions {
  /** 掃描版 PDF、圖片頁最多轉幾頁（0 是全部；設定 → AI 模型的「PDF 轉圖片」） */
  cap?: number;
  /** 有文字的 PDF 裡以圖片為主的頁也轉成圖片（對話附檔要；文件節點只用文字，不轉） */
  pictures?: boolean;
}

export async function extractFile(name: string, bytes: ArrayBuffer, o: ExtractOptions = {}): Promise<FileText> {
  let src = await readDocument(name, bytes, () => {});
  const scan = { cap: o.cap ?? 0, tip: "" };
  if (src.kind === "text" && src.scanned) src = await scannedToImages(src, () => {}, () => {}, scan);
  else if (src.kind === "text" && o.pictures) src = await withPictures(src, () => {}, () => {}, scan);
  if (src.kind === "images") return { text: "", images: src.images.map((i) => i.b64) };
  const text = src.units
    .filter((u) => u.text.trim())
    .map((u) => (u.loc_kind !== "none" && u.n != null ? `${pageMark(u.loc_kind, u.n)}\n${u.text}` : u.text))
    .join("\n\n");
  return { text, images: (src.images ?? []).map((i) => i.b64) };
}

/** 讀檔並抽出內容；key 相同時用快取（失敗的不留在快取裡，下次會重試；之後才改的頁數設定不影響已經讀過的）。 */
function fileText(key: string, name: string, load: () => Promise<ArrayBuffer>, o: ExtractOptions): Promise<FileText> {
  let p = cache.get(key);
  if (!p) {
    p = load().then((b) => extractFile(name, b, o));
    cache.set(key, p);
    p.catch(() => cache.delete(key));
  }
  return p;
}

/** 已經讀過的內容（沒有讀過或還沒讀完時是 undefined） */
const done = new Map<string, FileText>();
export function peekFile(key: string): FileText | undefined {
  return done.get(key);
}
export async function loadFile(key: string, name: string, load: () => Promise<ArrayBuffer>, o: ExtractOptions = {}): Promise<FileText> {
  const f = await fileText(key, name, load, o);
  done.set(key, f);
  return f;
}

/**
 * 檔案內容的總字數上限：約上下文長度的 45%（和文件分析切段相同；最少 1500、最多 40000 字）。
 * 線上模型沒有設定上下文長度時用 32K 估算。
 */
export function filesBudget(ctx: number | null): number {
  return Math.max(1500, Math.min(40000, Math.floor((ctx ?? 32768) * 0.45)));
}

/** 依預算分給每個檔案（平均分，短的檔案用不完的額度留給其他檔案）。回傳每個檔案能用的字數。 */
export function splitBudget(lengths: number[], budget: number): number[] {
  const out = lengths.map(() => 0);
  let left = budget;
  let rest = lengths.map((_, i) => i);
  while (rest.length && left > 0) {
    const share = Math.floor(left / rest.length);
    const next: number[] = [];
    for (const i of rest) {
      const want = lengths[i] - out[i];
      if (want <= share) {
        out[i] += want;
        left -= want;
      } else next.push(i);
    }
    if (next.length === rest.length) {
      for (const i of next) out[i] += share;
      break;
    }
    rest = next;
  }
  return out;
}

export const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "…" : s);

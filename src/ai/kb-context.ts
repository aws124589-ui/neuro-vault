/**
 * 個人知識庫（RAG 檢索增強）接進問答、對話、AI 助手：把搜尋結果變成給模型看的段落，
 * 模型用 [K1] 這種編號引用；顯示時換成看得懂的出處「〔📚 檔名 p.3〕」（存進對話紀錄的也是這個，換了段落編號也不會錯）。
 * 這裡只有純函式；搜尋與畫面在 ui/kb-cite.ts。
 */
import type { KbHit } from "../data/types";
import { pt } from "./prompts";

export interface KbPassage extends KbHit {
  /** 給模型看的編號：K1、K2… */
  ref: string;
  /** 段落所在的頁（或投影片）範圍，從頁碼標記算出來；沒有標記時是 null */
  span: { kind: "page" | "slide" | "sheet"; from: number; to: number } | null;
  /** 顯示用的位置，例如「p.3」「p.3–4」「投影片 2」；沒有時是 null */
  loc: string | null;
  /** 段落文字（拿掉切段時加上的標題與開頭的頁碼標記） */
  body: string;
}

/** 相似度低於這個值的段落不給模型（多半不相關，只會干擾回答） */
export const MIN_SCORE = 0.4;
/** 也去掉和最相關的那段差太多的段落 */
export const MAX_GAP = 0.25;

const MARK = /^〔(?:p\.|投影片|工作表)\s*\d+〕\n?/;
const MARKS = /〔(p\.|投影片|工作表)\s*(\d+)〕/g;
const SPAN_KIND: Record<string, "page" | "slide" | "sheet"> = { "p.": "page", 投影片: "slide", 工作表: "sheet" };
const SPAN_TEXT = { page: "p.", slide: "投影片 ", sheet: "工作表 " };

/** 段落跨過的頁：開頭補上的標記是起點，段落中間的標記是後面的頁 */
function spanOf(text: string): KbPassage["span"] {
  const ms = [...text.matchAll(MARKS)];
  if (!ms.length) return null;
  const nums = ms.filter((m) => m[1] === ms[0][1]).map((m) => Number(m[2]));
  return { kind: SPAN_KIND[ms[0][1]], from: Math.min(...nums), to: Math.max(...nums) };
}

const locText = (s: NonNullable<KbPassage["span"]>) => SPAN_TEXT[s.kind] + (s.to > s.from ? `${s.from}–${s.to}` : s.from);

/** 搜尋結果 → 給模型看的段落（依相關度，去掉太不相關的），編號 K1 起 */
export function toPassages(hits: KbHit[]): KbPassage[] {
  const top = hits.reduce((m, h) => Math.max(m, h.score), -1);
  return hits
    .filter((h) => h.score >= MIN_SCORE && h.score >= top - MAX_GAP)
    .map((h, i) => {
      let body = h.title && h.text.startsWith(h.title + "\n") ? h.text.slice(h.title.length + 1) : h.text;
      const span = spanOf(body);
      const m = MARK.exec(body);
      if (m) body = body.slice(m[0].length);
      return { ...h, ref: `K${i + 1}`, span, loc: span ? locText(span) : null, body: body.trim() };
    });
}

/** 出處的文字：檔名或節點標題＋位置 */
export function passageSource(p: KbPassage): string {
  const name = p.title || p.source_label || "";
  return p.loc ? `${name} ${p.loc}` : name;
}

/** 提示詞裡的一段：給模型看的段落清單（沒有段落時是空字串） */
export function kbPromptBlock(passages: KbPassage[]): string {
  if (!passages.length) return "";
  const list = passages.map((p) => `[${p.ref}]｜${passageSource(p)}｜${p.body.replace(/\s+/g, " ")}`).join("\n");
  return pt("kb.passages", { list });
}

/** 模型寫的引用：[K1]、[K-1]、［K1］、[K1, K2] */
const REF = /[[［]\s*K-?\d+(?:\s*[,，、;；]\s*K-?\d+)*\s*[\]］]/gi;

/** 回答裡引用了哪幾段（依出現順序、不重複） */
export function kbCited(text: string, passages: KbPassage[]): KbPassage[] {
  const out: KbPassage[] = [];
  for (const m of text.matchAll(REF))
    for (const n of m[0].match(/\d+/g) ?? []) {
      const p = passages[Number(n) - 1];
      if (p && !out.includes(p)) out.push(p);
    }
  return out;
}

/** 拿掉引用個人知識庫的句子（問答的「數字對不對得上筆記」檢查只看引用筆記的句子） */
export function dropKbSentences(text: string): string {
  // 引用標記可能在句號之後（「…增加。[K1]」），標記跟著前一句
  const ref = REF.source;
  return text
    .split(new RegExp(`(?<=[。！？!?\\n](?:\\s*${ref})*)(?!\\s*${ref})`, "i"))
    .filter((s) => !new RegExp(ref, "i").test(s))
    .join("");
}

/** 把 [K1] 換成看得懂的出處「〔📚 檔名 p.3〕」；不認得的編號拿掉（模型編出來的） */
export function kbInline(text: string, passages: KbPassage[]): string {
  return text.replace(REF, (m) => {
    const names = [...new Set((m.match(/\d+/g) ?? []).map((n) => passages[Number(n) - 1]).filter(Boolean).map((p) => passageSource(p!)))];
    return names.length ? `〔📚 ${names.join("、")}〕` : "";
  });
}

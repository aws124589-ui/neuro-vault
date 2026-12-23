/**
 * 對話搬家：讀取其他 AI 的匯出檔，或貼上的對話文字（規格 §2.8）。
 * 清單驅動：支援新的服務只要在 SOURCES 加一筆（偵測＋解析），格式改了也只要修那一家。
 */
import { unzipSync } from "fflate";
import { UserError } from "../../doc/errors";
import { decodeText } from "../../doc/text";
import { t as tr } from "../../i18n";
import { isChatGpt, parseChatGpt } from "./chatgpt";
import { isClaude, parseClaude } from "./claude";
import { isGemini, parseGemini } from "./gemini";
import { isGrok, parseGrok } from "./grok";
import { parsePasted } from "./paste";
import { parsePastedHtml } from "./paste-html";
import type { ChatOrigin, ImportedChat } from "./types";

export type { ImportedChat, ImportedMessage, ChatOrigin } from "./types";
export { parsePasted, parsePastedHtml };

export interface ChatSource {
  id: ChatOrigin;
  /** 服務名稱（品牌名，不翻譯） */
  name: string;
  /** data 是匯出檔陣列的前幾個元素（大檔只拿得到一部分） */
  detect(data: unknown): boolean;
  parse(data: unknown): ImportedChat[];
  /** 要整份一起解析（例如 Gemini 依時間把紀錄合成對話）；否則一次解析一段 */
  whole?: boolean;
}

export const SOURCES: ChatSource[] = [
  { id: "chatgpt", name: "ChatGPT", detect: isChatGpt, parse: parseChatGpt },
  { id: "claude", name: "Claude", detect: isClaude, parse: parseClaude },
  { id: "gemini", name: "Gemini", detect: isGemini, parse: parseGemini, whole: true },
  { id: "grok", name: "Grok", detect: isGrok, parse: parseGrok },
];

export const sourceName = (origin: string) => SOURCES.find((s) => s.id === origin)?.name ?? null;

/** 匯出檔裡的對話清單檔名 */
const LIST_FILE = /(^|\/)conversations\.json$/i;

/**
 * 讀取匯出檔：zip（找裡面的 conversations.json）、json，或對話文字（txt、md，當成貼上的文字）。
 * 回傳辨認出的服務與對話；看不懂時丟出 UserError。
 */
export function readExport(name: string, bytes: ArrayBuffer): { source: ChatSource | null; chats: ImportedChat[] } {
  const u8 = new Uint8Array(bytes);
  let text: string;
  if (/\.zip$/i.test(name) || (u8[0] === 0x50 && u8[1] === 0x4b)) {
    let files: Record<string, Uint8Array>;
    try {
      files = unzipSync(u8, { filter: (f) => LIST_FILE.test(f.name) });
    } catch {
      throw new UserError(tr("cim.e.zip"));
    }
    const key = Object.keys(files)[0];
    if (!key) throw new UserError(tr("cim.e.noList"), tr("cim.e.noList.tip"));
    text = new TextDecoder("utf-8").decode(files[key]);
  } else text = decodeText(u8);

  if (/\.(txt|md|markdown)$/i.test(name)) {
    const one = parsePasted(text, { title: name.replace(/\.[^.]+$/, "") });
    return { source: null, chats: one ? [one] : [] };
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new UserError(tr("cim.e.json"));
  }
  const source = SOURCES.find((s) => s.detect(data));
  if (!source) throw new UserError(tr("cim.e.unknown"), tr("cim.e.unknown.tip"));
  return { source, chats: source.parse(data) };
}

/**
 * 拖進視窗的檔案像不像對話匯出檔：zip（文件分析不支援 zip），或 conversations.json／分段的 conversations-000.json。
 * 是的話直接交給對話搬家，不走文件分析（文件分析單檔只到 30 MB）。
 */
export function isChatExportName(path: string): boolean {
  const base = path.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  return base.endsWith(".zip") || /^conversations(-\d+)?\.json$/.test(base);
}

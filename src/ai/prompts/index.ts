/**
 * AI 提示詞：pt(key, 參數) 取得目前介面語言的提示詞，AI 也就用那個語言回答。
 * 提示詞和介面文字分開存放；之後的「提示詞設定」可以用同一組 key 覆寫（overrides）。
 * 新增語言：加一個字典檔，並在 PROMPTS 加一筆（少了 key 會無法編譯）。
 */
import { type Lang, lang } from "../../i18n";
import { en } from "./en";
import { zhTW } from "./zh-TW";

export type PromptKey = keyof typeof zhTW;

const PROMPTS: Record<Lang, Record<PromptKey, string>> = { "zh-TW": zhTW, en };

/** 使用者自訂的提示詞（之後由設定提供；目前是空的） */
let overrides: Partial<Record<Lang, Partial<Record<PromptKey, string>>>> = {};

export function setPromptOverrides(o: typeof overrides): void {
  overrides = o;
}

/** 預設的提示詞（不含使用者的自訂） */
export function defaultPrompt(key: PromptKey, l: Lang = lang()): string {
  return PROMPTS[l][key];
}

export function pt(key: PromptKey, params?: Record<string, string | number>): string {
  const l = lang();
  const s = overrides[l]?.[key] ?? PROMPTS[l][key] ?? zhTW[key];
  // 只取代一次（代入的文件內容裡如果剛好有 {xxx} 也不會被再處理）
  return params ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m)) : s;
}

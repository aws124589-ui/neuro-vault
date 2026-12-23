/**
 * 多語言：t(key, 參數) 取得目前語言的文字。
 * - 字串放在各語言的字典資料夾（zh-TW/ 是 key 的來源；en/ 少了 key 會無法編譯）
 * - 固定的 HTML 用 data-i18n（文字）、data-i18n-html（含 <b> 等標記的文字）、data-i18n-title（提示）、data-i18n-ph（輸入框提示）標記，
 *   切換語言時 applyI18n 會重新填入
 * - 動態產生的畫面在 render 時呼叫 t()，並用 onLangChange 在切換語言時重畫
 * 新增語言：加一個字典資料夾（照 en/ 的樣子），並在 LANGS 和 DICTS 各加一筆。
 */
import { en } from "./en/index";
import { zhTW } from "./zh-TW/index";
import { EXPERIMENTAL_KEYS } from "./experimental";

export type Key = keyof typeof zhTW;
export type Dict = Record<Key, string>;

export const LANGS = [
  { id: "en", name: "English" },
  { id: "zh-TW", name: "繁體中文" },
] as const;
export type Lang = (typeof LANGS)[number]["id"];
export const DEFAULT_LANG: Lang = "en";

const DICTS: Record<Lang, Dict> = { "zh-TW": zhTW, en };

let cur: Lang = DEFAULT_LANG;
const listeners = new Set<(l: Lang) => void>();

export const isLang = (v: unknown): v is Lang => LANGS.some((l) => l.id === v);
export const lang = () => cur;

/** 取得文字；{name} 由 params 代入。找不到時退回中文，再找不到就回傳 key（方便發現漏掉的字串）。 */
export function t(key: Key, params?: Record<string, string | number>): string {
  let s = DICTS[cur][key] ?? zhTW[key] ?? key;
  // 登記在 experimental.ts 的文字（還沒完成或還沒實測的功能）加上「（實驗）」
  if (EXPERIMENTAL_KEYS.has(key)) s += DICTS[cur]["exp.tag"];
  return params ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m)) : s;
}

/** 把 data-i18n 標記的元素填上目前語言的文字 */
export function applyI18n(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => (el.textContent = t(el.dataset.i18n as Key)));
  root.querySelectorAll<HTMLElement>("[data-i18n-html]").forEach((el) => (el.innerHTML = t(el.dataset.i18nHtml as Key)));
  root.querySelectorAll<HTMLElement>("[data-i18n-title]").forEach((el) => (el.title = t(el.dataset.i18nTitle as Key)));
  root.querySelectorAll<HTMLInputElement>("[data-i18n-ph]").forEach((el) => (el.placeholder = t(el.dataset.i18nPh as Key)));
}

export function setLang(l: Lang): void {
  if (l === cur) return;
  cur = l;
  if (typeof document !== "undefined") {
    document.documentElement.lang = l;
    applyI18n();
  }
  for (const fn of listeners) fn(l);
}

/** 切換語言時呼叫（用來重畫動態產生的畫面） */
export function onLangChange(fn: (l: Lang) => void): void {
  listeners.add(fn);
}

/**
 * 程式碼語法高亮：對話的程式碼區塊、節點面板與筆記模式的程式碼節點（C）共用。
 * 用 highlight.js（BSD-3-Clause）只載入常用語言；輸出一律是上了 class 的 <span>，顏色全部交給 CSS（styles/code-hl.css），
 * 所以換配色風格（設定 → 外觀）只要換 body 的 data-code-style，不用重畫。「不上色」也是一種風格（顏色都用預設字色）。
 * 清單驅動：新增一種風格只要在 CODE_STYLES 加一筆、在 code-hl.css 加一組顏色。
 */
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import markdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import powershell from "highlight.js/lib/languages/powershell";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import { parseCode, codeStats } from "../core/code-body";
import { type Key, t } from "../i18n";

const LANGS = { bash, c, cpp, csharp, css, go, java, javascript, json, kotlin, markdown, php, powershell, python, ruby, rust, sql, swift, typescript, xml, yaml };
for (const [name, def] of Object.entries(LANGS)) hljs.registerLanguage(name, def);
hljs.configure({ classPrefix: "hl-" });

/** 配色風格（設定 → 外觀）；theme 跟著介面主題的顏色 */
export const CODE_STYLES: readonly { id: string; label: Key }[] = [
  { id: "theme", label: "set.codeStyle.theme" },
  { id: "monokai", label: "set.codeStyle.monokai" },
  { id: "dracula", label: "set.codeStyle.dracula" },
  { id: "nord", label: "set.codeStyle.nord" },
  { id: "github", label: "set.codeStyle.github" },
  { id: "off", label: "set.codeStyle.off" },
];
export const DEFAULT_CODE_STYLE = "theme";

/** 沒標語言時自動判斷的上限（太長的就不猜，免得卡住） */
const AUTO_MAX = 20000;

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

/** 程式碼節點的內文 → 顯示用的 HTML：第一行左邊是語言，右邊是行數與字元數（節點面板與筆記模式共用） */
export function codeView(body: string): string {
  const c = parseCode(body);
  const s = codeStats(c.code);
  const stat = t("code.stats", { lines: s.lines.toLocaleString(), chars: s.chars.toLocaleString() });
  return `<pre class="bv-code"><span class="bv-head"><span class="bv-lang">${esc(c.lang)}</span><span class="bv-stat">${esc(stat)}</span></span><code>${highlightCode(c.code, c.lang)}</code></pre>`;
}

/** 程式碼 → 上了色的 HTML（已經跳脫）；認不得的語言照原樣 */
export function highlightCode(code: string, lang: string): string {
  try {
    const l = lang.trim().toLowerCase();
    if (l && hljs.getLanguage(l)) return hljs.highlight(code, { language: l, ignoreIllegals: true }).value;
    if (!l && code.length <= AUTO_MAX) return hljs.highlightAuto(code).value;
  } catch {
    // 上色失敗就照原樣顯示
  }
  return esc(code);
}

/** 把設定的風格套到畫面上 */
export function applyCodeStyle(id: string): void {
  document.body.dataset.codeStyle = CODE_STYLES.some((s) => s.id === id) ? id : DEFAULT_CODE_STYLE;
}

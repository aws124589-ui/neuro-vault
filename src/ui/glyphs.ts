/**
 * 自己畫的線條圖示，取代介面上的彩色 emoji。
 * - 圖示用 currentColor 畫，跟著所在文字的顏色走，所以淺色、深色主題自動對得上；
 *   有意義的顏色（警告、禁止、激活、星號）用主題變數（--am、--rd、--vi），由 CSS 的 .gi-am 等決定
 * - 程式與文字仍然寫 emoji（資料、訊息、清單都不用改），畫面上由 startGlyphs 把登記過的 emoji 換成圖示；
 *   新增一個圖示只要在 GLYPHS 加一筆
 * - 不轉換的地方：輸入框、下拉選單、筆記內文（data-raw：使用者自己的內容，螢光筆也要靠原文對位置）、滑鼠提示、畫布
 */

type Tone = "am" | "rd" | "vi";
interface Glyph {
  /** 24×24 的 SVG 內容（線條；要填滿的部分加 class="f"） */
  d: string;
  tone?: Tone;
}

const p = (d: string) => `<path d="${d}"/>`;
const pf = (d: string) => `<path class="f" d="${d}"/>`;
const c = (x: number, y: number, r: number, fill = false) => `<circle${fill ? ' class="f"' : ""} cx="${x}" cy="${y}" r="${r}"/>`;

const LOCK_BODY = `<rect x="5" y="10.5" width="14" height="10" rx="2"/>` + c(12, 15.5, 1.2, true);
const DOC = "M6 3h8l4 4v14H6z M14 3v4h4";

/** emoji → 圖示 */
export const GLYPHS: Record<string, Glyph> = {
  "📚": { d: p("M4 4h4v16H4z M10 4h4v16h-4z M4 8h4 M10 8h4 M4 16h4 M10 16h4") + p("M15.6 5.3l3.4-.8 3 14.6-3.4.8z") },
  "💬": { d: p("M4.5 4.5h15a1.5 1.5 0 0 1 1.5 1.5v9.5a1.5 1.5 0 0 1-1.5 1.5H10l-5 4v-4h-.5A1.5 1.5 0 0 1 3 15.5V6a1.5 1.5 0 0 1 1.5-1.5z M7.5 9h9 M7.5 12.5h6") },
  "🗨": { d: p("M12 4c5 0 9 3.1 9 7s-4 7-9 7c-1.1 0-2.1-.1-3.1-.4L4 20l1.3-3.9C3.8 14.8 3 13 3 11c0-3.9 4-7 9-7z") },
  "⚡": { d: pf("M13.5 2.5L5 13.5h6l-1.5 8 8.5-11h-6z"), tone: "vi" },
  "✨": { d: p("M10 3l1.7 4.8 4.8 1.7-4.8 1.7L10 16l-1.7-4.8-4.8-1.7 4.8-1.7z") + p("M18 13.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z M18.5 3v3.5 M16.75 4.75h3.5") },
  "📄": { d: p(`${DOC} M9 12h6 M9 15.5h6 M9 8.5h2.5`) },
  "📝": { d: p("M12 21H5V3h9l4 4v4 M14 3v4h4 M8 9h6 M8 12.5h4") + p("M13.5 21l.8-3.3 5.2-5.2 2.5 2.5-5.2 5.2z") },
  "📕": { d: p("M6.5 3H19v15H6.5A2.5 2.5 0 0 0 4 20.5v-15A2.5 2.5 0 0 1 6.5 3z M4 20.5A1.5 1.5 0 0 0 5.5 22H19v-4 M9 7.5h6") },
  "📖": { d: p("M3 5.5c3-1.2 6-1 9 1 3-2 6-2.2 9-1v13.5c-3-1.2-6-1-9 1-3-2-6-2.2-9-1z M12 6.5V20") },
  "🤖": { d: `<rect x="5" y="8" width="14" height="11" rx="2.5"/>` + p("M12 8V5 M9.5 16h5 M3 12v3 M21 12v3") + c(12, 4, 1.1) + c(9.5, 12.5, 1.2, true) + c(14.5, 12.5, 1.2, true) },
  "⚙": {
    d:
      p("M12 2.8l1.5 2.2 2.6-.7.6 2.6 2.6.6-.7 2.6 2.2 1.5-2.2 1.5.7 2.6-2.6.6-.6 2.6-2.6-.7L12 21.2l-1.5-2.2-2.6.7-.6-2.6-2.6-.6.7-2.6L3.2 12l2.2-1.5-.7-2.6 2.6-.6.6-2.6 2.6.7z") +
      c(12, 12, 3),
  },
  "🔍": { d: c(10.5, 10.5, 6) + p("M15 15l5.5 5.5") },
  "📌": { d: p("M8.5 3h7 M10 3v6l-3.5 4h11L14 9V3 M12 13v8") },
  "🧭": { d: c(12, 12, 9) + pf("M15.8 8.2l-2.4 5.2-5.2 2.4 2.4-5.2z") },
  "🎒": { d: p("M6 10.5a6 6 0 0 1 12 0v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 19.5z M9.5 4.8a2.5 2.5 0 0 1 5 0 M8.5 14.5h7v4h-7z M6 13H4.5v5H6 M18 13h1.5v5H18") },
  "🧪": { d: p("M9 3h6 M10 3v6.5L5.2 18a2 2 0 0 0 1.8 3h10a2 2 0 0 0 1.8-3L14 9.5V3 M7.3 15h9.4") },
  "🌱": { d: p("M12 21v-9 M12 12C12 8 9.5 6 5 6c0 4 2.5 6 7 6z M12 14.5c0-3.5 2.5-5.5 7-5.5 0 3.5-2.5 5.5-7 5.5z M7.5 21h9") },
  "🚫": { d: c(12, 12, 8.5) + p("M6 6l12 12"), tone: "rd" },
  "🔒": { d: LOCK_BODY + p("M8 10.5V7.5a4 4 0 0 1 8 0v3") },
  "🔓": { d: LOCK_BODY + p("M8 10.5V7.5a4 4 0 0 1 7.6-1.7") },
  "🔐": { d: LOCK_BODY + p("M8 10.5V7.5a4 4 0 0 1 8 0v3 M12 16.5v2") },
  "📎": { d: p("M19.5 11.5l-7.6 7.6a4.8 4.8 0 0 1-6.8-6.8l8.3-8.3a3.2 3.2 0 0 1 4.5 4.5l-8.3 8.3a1.6 1.6 0 0 1-2.3-2.3l7.6-7.6") },
  "🎨": {
    d:
      p("M12 3a9 9 0 1 0 0 18c1.2 0 1.8-.8 1.8-1.7 0-1.4-1.3-1.8-1.3-3 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3z") +
      c(7.5, 11.5, 1.2, true) + c(9.5, 7.3, 1.2, true) + c(14, 6.8, 1.2, true) + c(17.3, 9.8, 1.2, true),
  },
  "🗃": { d: p("M3 4h18v5H3z M4.5 9v11h15V9 M10 13h4") },
  "🗂": { d: p("M3.5 9h5.5l2 2h9.5v9h-17z M5.5 6.5V5h5l2 2h6.5v2") },
  "📁": { d: p("M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z") },
  "📂": { d: p("M3 18.5v-12A1.5 1.5 0 0 1 4.5 5H9l2 2.5h6.5A1.5 1.5 0 0 1 19 9v1.5 M3 18.5l2.7-7a1.5 1.5 0 0 1 1.4-1h14l-3 8.5a1.5 1.5 0 0 1-1.4 1H4.5A1.5 1.5 0 0 1 3 18.5z") },
  "🔄": { d: p("M19.5 10A8 8 0 0 0 5.2 7.5 M4.5 3.5v4h4 M4.5 14a8 8 0 0 0 14.3 2.5 M19.5 20.5v-4h-4") },
  "📋": { d: p("M8.5 4.5H6.5a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-15a1 1 0 0 0-1-1h-2 M8.5 3h7v3h-7z M8.5 11h7 M8.5 14.5h7 M8.5 18h4") },
  "🖼": { d: `<rect x="3" y="4.5" width="18" height="15" rx="1.5"/>` + c(8.5, 9.5, 1.6) + p("M21 15.5l-5-5-8.5 9") },
  "🎞": { d: `<rect x="3.5" y="3.5" width="17" height="17" rx="1.5"/>` + p("M7.5 3.5v17 M16.5 3.5v17 M3.5 8h4 M3.5 12h4 M3.5 16h4 M16.5 8h4 M16.5 12h4 M16.5 16h4") },
  "🌐": { d: c(12, 12, 9) + p("M3 12h18 M12 3c2.4 2.5 3.6 5.5 3.6 9s-1.2 6.5-3.6 9c-2.4-2.5-3.6-5.5-3.6-9S9.6 5.5 12 3z") },
  "📊": { d: p("M3.5 20.5h17 M6.5 20.5v-6 M10.5 20.5V9 M14.5 20.5v-8 M18.5 20.5V5") },
  "🕒": { d: c(12, 12, 9) + p("M12 7v5h4") },
  "💾": { d: p("M5 3h11l4 4v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M7.5 3v5h7V3 M7 21v-7h10v7") },
  "🔗": { d: p("M10 14a4 4 0 0 0 5.7 0l3.5-3.5a4 4 0 0 0-5.7-5.7L12.3 6 M14 10a4 4 0 0 0-5.7 0l-3.5 3.5a4 4 0 0 0 5.7 5.7l1.2-1.2") },
  "🖍": { d: p("M14.5 4l5.5 5.5-7.5 7.5L7 11.5z M7 11.5l-2.5 5 3 3 5-2.5 M3 21h7") },
  "🖌": { d: p("M20.5 3.5l-9 9 M11.5 12.5c-1.7-1.7-4.6-.9-5 1.8-.3 2-1.3 3.2-3 3.7 3 2.1 7.7 1.1 8.6-2 .4-1.3.2-2.5-.6-3.5z") },
  "❓": { d: c(12, 12, 9) + p("M9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.7.4-1.1 1-1.1 1.8v.5") + c(12, 17, 0.9, true) },
  "☕": { d: p("M4 9.5h13v5.5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z M17 11.5h1.5a2.5 2.5 0 0 1 0 5H17 M8 3.5c-.8 1 .8 2 0 3 M12 3.5c-.8 1 .8 2 0 3") },
  "⭐": { d: p("M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z"), tone: "am" },
  "☀": { d: c(12, 12, 4) + p("M12 2.5v2.5 M12 19v2.5 M2.5 12H5 M19 12h2.5 M5.3 5.3l1.8 1.8 M16.9 16.9l1.8 1.8 M5.3 18.7l1.8-1.8 M16.9 7.1l1.8-1.8") },
  "⚠": { d: p("M10.3 4.5a2 2 0 0 1 3.4 0l8 13.5a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3z M12 9.5v4.5") + c(12, 17.2, 0.9, true), tone: "am" },
  "🧩": { d: p("M10 4.5a2 2 0 0 1 4 0V6h4a1 1 0 0 1 1 1v4h-1.5a2 2 0 0 0 0 4H19v4a1 1 0 0 1-1 1h-4v-1.5a2 2 0 0 0-4 0V20H6a1 1 0 0 1-1-1v-4h1.5a2 2 0 0 0 0-4H5V7a1 1 0 0 1 1-1h4z") },
  "⛃": { d: p("M4 5h16l-6 7.5v6l-4 2v-8z") },
  "✂": { d: c(6, 6, 2.5) + c(6, 18, 2.5) + p("M8.2 7.3L20 17.5 M8.2 16.7L20 6.5") },
  "⌨": { d: `<rect x="2.5" y="6" width="19" height="12" rx="2"/>` + p("M6 9.5h.01 M9.3 9.5h.01 M12.6 9.5h.01 M15.9 9.5h.01 M18.5 9.5h.01 M7 14.5h10") },
};

/** 一個圖示的 SVG（給要直接組 HTML 的地方用） */
export function glyphHtml(ch: string): string {
  const g = GLYPHS[ch];
  if (!g) return ch;
  return `<svg class="gi${g.tone ? " gi-" + g.tone : ""}" viewBox="0 0 24 24" aria-hidden="true">${g.d}</svg>`;
}

// emoji 後面可能跟著變體選擇符（U+FE0F），一起換掉
const KEYS = Object.keys(GLYPHS).sort((a, b) => b.length - a.length);
const ALT = `(${KEYS.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\uFE0F?`;
/** 切開用（全域）；只判斷有沒有時用 HAS，不會動到 lastIndex */
export const GLYPH_RE = new RegExp(ALT, "gu");
const HAS = new RegExp(ALT, "u");

/** 不轉換的元素：輸入框與下拉選單（放不進圖示）、程式與圖形、筆記內文（data-raw） */
const SKIP = "textarea, input, select, option, script, style, svg, canvas, [data-raw]";

/** 把文字切成文字與圖示（純函式，測試用） */
export function splitGlyphs(text: string): (string | { glyph: string })[] {
  const out: (string | { glyph: string })[] = [];
  let last = 0;
  // matchAll 會從 lastIndex 接著找，先歸零
  GLYPH_RE.lastIndex = 0;
  for (const m of text.matchAll(GLYPH_RE)) {
    if (m.index! > last) out.push(text.slice(last, m.index));
    out.push({ glyph: m[1] });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

let tpl: HTMLTemplateElement | null = null;
function svgNode(ch: string): Node {
  tpl ??= document.createElement("template");
  tpl.innerHTML = glyphHtml(ch);
  return tpl.content.firstChild!;
}

function convertText(node: Text) {
  const text = node.data;
  if (!HAS.test(text)) return;
  const parent = node.parentElement;
  if (!parent || parent.closest(SKIP)) return;
  const parts = splitGlyphs(text);
  // 沒有切出圖示時不要動：換上一樣的文字又會觸發轉換，變成無限迴圈
  if (parts.every((x) => typeof x === "string")) return;
  const frag = document.createDocumentFragment();
  for (const part of parts) frag.append(typeof part === "string" ? document.createTextNode(part) : svgNode(part.glyph));
  node.replaceWith(frag);
}

function convertTree(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) return convertText(root as Text);
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
  if (root instanceof Element && root.closest(SKIP)) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const found: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (HAS.test((n as Text).data)) found.push(n as Text);
  for (const t of found) convertText(t);
}

/** 開始轉換：先轉現有的畫面，之後新加上或改過的文字也跟著轉 */
export function startGlyphs(root: HTMLElement = document.body): void {
  convertTree(root);
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "characterData") convertText(r.target as Text);
      else for (const n of r.addedNodes) if (n.isConnected) convertTree(n);
    }
  }).observe(root, { childList: true, subtree: true, characterData: true });
}

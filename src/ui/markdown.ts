/**
 * AI 回答的 Markdown 顯示（對話、問答、AI 助手共用）。
 *
 * AI 的輸出、匯入的文件與對話內容都是**不可信任的資料**，所以：
 * 1. markdown-it 關閉原始 HTML（html: false）、不自動把網址變成連結；圖片不載入（不會去抓外部網址），只顯示說明文字
 * 2. 連結只顯示文字，網址放在滑鼠提示裡，不能點（點了會讓整個程式的畫面跳走）
 * 3. 產生的 HTML 再用 DOMPurify 淨化，只留下排版用的標籤與 class、title
 * 4. 節點標籤 [N-05] 這類「程式自己產生的 HTML」在淨化之後才換進去
 * 筆記內文（ui/note-body.ts）也用這裡，多認得螢光筆 ==文字==。
 */
import MarkdownIt from "markdown-it";
import DOMPurify from "dompurify";

type Md = InstanceType<typeof MarkdownIt>;
type InlineRule = Parameters<Md["inline"]["ruler"]["before"]>[2];
const isSpace = (c: string | undefined) => !c || /\s/.test(c);

/**
 * 螢光筆 ==文字==（只用在筆記內文）：開頭的 == 後面、結尾的 == 前面都不能是空白，
 * 所以「a == b」這種比較式不會被當成標記；=== 也不算。裡面的粗體、參照照樣排版。
 */
const markRule: InlineRule = (state, silent) => {
  const { src, pos, posMax } = state;
  if (src[pos] !== "=" || src[pos + 1] !== "=" || src[pos - 1] === "=" || src[pos + 2] === "=" || isSpace(src[pos + 2])) return false;
  let end = src.indexOf("==", pos + 3);
  while (end !== -1 && end + 2 <= posMax && (isSpace(src[end - 1]) || src[end + 2] === "=")) end = src.indexOf("==", end + 1);
  if (end === -1 || end + 2 > posMax) return false;
  if (!silent) {
    state.push("mark_open", "mark", 1);
    state.pos = pos + 2;
    state.posMax = end;
    state.md.inline.tokenize(state);
    state.posMax = posMax;
    state.push("mark_close", "mark", -1);
  }
  state.pos = end + 2;
  return true;
};

function makeMd(highlight: boolean): Md {
  const md = new MarkdownIt({ html: false, linkify: false, breaks: true, typographer: false });
  // 圖片：不載入，只顯示「🖼 說明文字」，網址放在 title
  md.renderer.rules.image = (tokens, i) =>
    `<span class="md-link" title="${md.utils.escapeHtml(String(tokens[i].attrGet("src") ?? ""))}">🖼 ${md.utils.escapeHtml(tokens[i].content)}</span>`;
  // 連結：只留文字，網址放在 title
  md.renderer.rules.link_open = (tokens, i) => `<span class="md-link" title="${md.utils.escapeHtml(String(tokens[i].attrGet("href") ?? ""))}">`;
  md.renderer.rules.link_close = () => "</span>";
  if (highlight) md.inline.ruler.before("emphasis", "mark", markRule);
  return md;
}
/** AI 回答用；筆記內文多認得螢光筆 ==文字== */
const mdAi = makeMd(false);
const mdNote = makeMd(true);

const ALLOWED_TAGS = [
  "p", "br", "strong", "em", "s", "del", "code", "pre", "blockquote", "hr", "span", "mark",
  "ul", "ol", "li", "h1", "h2", "h3", "h4", "h5", "h6",
  "table", "thead", "tbody", "tr", "th", "td",
];
const ALLOWED_ATTR = ["class", "title", "start"];

/** 淨化 HTML：只留排版用的標籤與屬性 */
export function sanitize(html: string): string {
  return DOMPurify.sanitize(html, { ALLOWED_TAGS, ALLOWED_ATTR, ALLOW_DATA_ATTR: false });
}

/** 佔位字元（Unicode 私用區，AI 回答裡不會出現） */
const PH = /(\d+)/g;

/**
 * 把 Markdown 轉成安全的 HTML。
 * marks：要在文字裡換成程式產生的 HTML 的片段（例如節點標籤），用 re 找出來、交給 html 產生；
 * html 回傳 null 表示不換（原樣顯示文字）。
 */
export function mdHtml(text: string, marks?: { re: RegExp; html: (m: RegExpMatchArray) => string | null }, opts?: { highlight?: boolean }): string {
  const md = opts?.highlight ? mdNote : mdAi;
  const slots: string[] = [];
  let src = text.replace(/[]/g, "");
  if (marks) {
    const re = new RegExp(marks.re.source, marks.re.flags.includes("g") ? marks.re.flags : marks.re.flags + "g");
    let out = "";
    let last = 0;
    for (const m of src.matchAll(re)) {
      const h = marks.html(m);
      out += src.slice(last, m.index) + (h === null ? m[0] : `${slots.push(h) - 1}`);
      last = m.index + m[0].length;
    }
    src = out + src.slice(last);
  }
  const html = sanitize(md.render(src));
  if (!slots.length) return html;
  // 只在文字裡換回來；佔位字元跑進屬性（例如連結網址）時直接拿掉，程式產生的 HTML 不能進到屬性裡
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  for (const el of tpl.content.querySelectorAll("*"))
    for (const a of [...el.attributes]) if (/[]/.test(a.value)) el.setAttribute(a.name, a.value.replace(PH, "").replace(/[]/g, ""));
  const walker = document.createTreeWalker(tpl.content, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) if (/\d+/.test(walker.currentNode.nodeValue ?? "")) texts.push(walker.currentNode as Text);
  for (const node of texts) {
    const holder = document.createElement("template");
    holder.innerHTML = (node.nodeValue ?? "").split(/(\d+)/).map((p) => {
      const m = /^(\d+)$/.exec(p);
      return m ? (slots[Number(m[1])] ?? "") : escText(p);
    }).join("");
    node.replaceWith(holder.content);
  }
  return tpl.innerHTML;
}

const escText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** 串流中的游標：放進最後一段文字的結尾（不要另起一行） */
export function withCaret(html: string, caret: string): string {
  const m = /(<\/(?:p|li|h[1-6]|td|th|code|blockquote)>\s*(?:<\/(?:ul|ol|pre|tr|tbody|table|blockquote)>\s*)*)$/.exec(html);
  return m ? html.slice(0, m.index) + caret + m[1] : html + caret;
}

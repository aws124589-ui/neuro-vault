/**
 * 貼上時剪貼簿裡的 HTML：依各家分享頁的網頁結構分出「問」與「答」。
 * 分享頁用 Ctrl+A、Ctrl+C 複製時，純文字裡通常沒有「你說：」這類發言標記（只放在給螢幕閱讀器的隱藏文字），
 * 但 HTML 會保留標籤與屬性，看得出誰在說話。
 * 清單驅動：一家一筆；網頁改版只要修那一家。認不出時回傳 null，改用 paste.ts 的文字標記。
 * 網頁版的結構沒有公開規格，隨時可能改；Claude 那筆沒有實測過（分享頁要登入）。
 */
import type { ImportedChat, ImportedMessage } from "./types";
import { IMAGE_MARK, titleOf } from "./types";

type Role = "user" | "assistant";

interface PageRule {
  /** 服務名稱（品牌名，不翻譯） */
  name: string;
  /** 依文件順序找出每則訊息；找不到時回傳空陣列 */
  turns(doc: Document): { role: Role; el: Element }[];
  /** 訊息裡要略過的部分（思考過程等） */
  skip?: string;
}

/** 依文件順序找符合的元素，略過被另一個符合元素包住的 */
function outermost(doc: Document, selector: string): Element[] {
  const all = [...doc.querySelectorAll(selector)];
  return all.filter((el) => !all.some((o) => o !== el && o.contains(el)));
}

export const PAGE_RULES: PageRule[] = [
  {
    name: "ChatGPT",
    turns: (doc) =>
      outermost(doc, "[data-message-author-role]")
        .map((el) => ({ role: el.getAttribute("data-message-author-role") as Role, el }))
        .filter((x) => x.role === "user" || x.role === "assistant"),
  },
  {
    name: "Claude",
    turns: (doc) =>
      outermost(doc, '[data-testid="user-message"], .font-claude-response, .font-claude-message').map((el) => ({
        role: el.matches('[data-testid="user-message"]') ? "user" : "assistant",
        el,
      })),
  },
  {
    name: "Gemini",
    turns: (doc) =>
      outermost(doc, "user-query, model-response, response-container").map((el) => ({
        role: el.matches("user-query") ? "user" : "assistant",
        el,
      })),
    skip: "model-thoughts, .thoughts-container",
  },
  {
    name: "DeepSeek",
    turns: (doc) =>
      outermost(doc, ".ds-message").map((el) => {
        const answer = el.querySelector(".ds-assistant-message-main-content");
        return answer ? { role: "assistant" as const, el: answer } : { role: "user" as const, el };
      }),
    skip: ".ds-think-content",
  },
];

/** 一律略過：按鈕、圖示、給螢幕閱讀器的隱藏文字 */
const NOISE = "script, style, noscript, template, svg, button, mat-icon, .sr-only, .visually-hidden, .cdk-visually-hidden";
const BLOCK = /^(P|DIV|SECTION|ARTICLE|UL|OL|TABLE|TR|BLOCKQUOTE|H[1-6]|HR|FIGURE|DETAILS|SUMMARY)$/;

/** 元素 → 純文字：段落換行、清單加「- 」、程式碼區塊用 ```語言 包起來（對話的「＋程式碼節點」認這個格式） */
export function htmlText(el: Element): string {
  let out = "";
  /** 剛寫下「- 」時，清單項目裡的段落不再換行 */
  let liAt = -1;
  const nl = (n: number) => {
    if (out.length === liAt) return;
    const have = /\n*$/.exec(out)![0].length;
    if (out && have < n) out += "\n".repeat(n - have);
  };
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      // 只有空白與換行的文字是 HTML 排版用的，不是內容
      if (/^\s*\n\s*$/.test(node.nodeValue ?? "")) return;
      out += (node.nodeValue ?? "").replace(/[ \t\f\v\u00a0]+/g, " ");
      return;
    }
    if (node.nodeType !== 1) return;
    const e = node as Element;
    const tag = e.tagName.toUpperCase();
    if (tag === "BR") return void (out += "\n");
    if (tag === "IMG") return void (out += IMAGE_MARK);
    if (tag === "PRE") {
      const code = e.querySelector("code") ?? e;
      const lang = /(?:^|\s)language-([\w+#.-]+)/.exec(code.getAttribute("class") ?? "")?.[1] ?? "";
      nl(2);
      out += "```" + lang + "\n" + (code.textContent ?? "").replace(/\n+$/, "") + "\n```";
      nl(2);
      return;
    }
    const block = BLOCK.test(tag);
    if (tag === "LI") {
      nl(1);
      out += "- ";
      liAt = out.length;
    } else if (block) nl(/^(P|H[1-6]|BLOCKQUOTE|TABLE|UL|OL)$/.test(tag) ? 2 : 1);
    for (const c of e.childNodes) walk(c);
    if (tag === "TD" || tag === "TH") out += "\t";
    if (block || tag === "LI") nl(/^(P|H[1-6]|BLOCKQUOTE|TABLE|UL|OL)$/.test(tag) ? 2 : 1);
  };
  walk(el);
  return out
    .split("\n")
    .map((l) => l.replace(/[ \t]+$/, "").replace(/^ (?=\S)/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^(- .*)\n\n(?=- )/gm, "$1\n")
    .trim();
}

/** 使用者訊息開頭殘留的發言標記（例如 Gemini 的「你說了」） */
const LEAD = /^(?:你說了?|你说了?|You said)\s*[:：]?\s*\n/i;

/**
 * 解析貼上時的 HTML。認出某一家的結構、而且至少有一則訊息時回傳對話，否則回傳 null。
 * `source` 是認出的服務名稱，顯示用。
 */
export function parsePastedHtml(html: string, opt: { title?: string; url?: string } = {}): { chat: ImportedChat; source: string } | null {
  if (!html.trim()) return null;
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const rule of PAGE_RULES) {
    const turns = rule.turns(doc);
    if (!turns.length) continue;
    const messages: ImportedMessage[] = [];
    for (const { role, el } of turns) {
      const copy = el.cloneNode(true) as Element;
      copy.querySelectorAll(NOISE + (rule.skip ? ", " + rule.skip : "")).forEach((x) => x.remove());
      let content = htmlText(copy);
      if (role === "user") content = content.replace(LEAD, "").trim();
      if (!content) continue;
      const prev = messages[messages.length - 1];
      if (prev && prev.role === role) prev.content += "\n\n" + content;
      else messages.push({ role, content });
    }
    if (!messages.length) continue;
    return {
      source: rule.name,
      chat: {
        title: (opt.title?.trim() || titleOf(messages)).slice(0, 60),
        origin: "paste",
        origin_url: opt.url?.trim() || null,
        messages,
      },
    };
  }
  return null;
}

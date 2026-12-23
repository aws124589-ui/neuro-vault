/**
 * 貼上的對話文字（例如在瀏覽器打開分享連結後全選複製）。
 * 依發言標記切成訊息：「You said:／ChatGPT said:」「你說：／ChatGPT 說：」「User:／Assistant:」「## User」等。
 * 找不到任何標記時，整段當成一則 AI 的回答。
 */
import type { ImportedChat, ImportedMessage } from "./types";
import { titleOf } from "./types";

/** 發言者的名稱（小寫比對）→ 角色。清單驅動：遇到新的寫法加一筆就好 */
const SPEAKERS: Record<string, "user" | "assistant"> = {
  you: "user",
  user: "user",
  human: "user",
  me: "user",
  你: "user",
  我: "user",
  使用者: "user",
  用戶: "user",
  chatgpt: "assistant",
  assistant: "assistant",
  claude: "assistant",
  gemini: "assistant",
  copilot: "assistant",
  deepseek: "assistant",
  grok: "assistant",
  perplexity: "assistant",
  ai: "assistant",
  助理: "assistant",
  助手: "assistant",
};

const NAMES = Object.keys(SPEAKERS)
  .sort((a, b) => b.length - a.length)
  .join("|");
/**
 * 一行開頭的發言標記：可以有 Markdown 標題（##）或粗體（**），名稱後面可以接 said／說，再接冒號。
 * 沒有冒號時，只接受 Markdown 標題整行只有名稱（例如「## User」）。
 */
const HEADER = new RegExp(
  `^\\s*(#{1,6}\\s+)?(?:\\*\\*|__)?\\s*(${NAMES})(?:\\s*(?:said|說|说))?\\s*(?:\\*\\*|__)?\\s*([:：])?\\s*(?:\\*\\*|__)?\\s*(.*)$`,
  "i",
);

function header(line: string): { role: "user" | "assistant"; rest: string } | null {
  const m = HEADER.exec(line);
  if (!m) return null;
  const [, heading, name, colon, rest] = m;
  if (!colon && !(heading && !rest.trim())) return null;
  return { role: SPEAKERS[name.toLowerCase()], rest: rest.trim() };
}

export function parsePasted(text: string, opt: { title?: string; url?: string } = {}): ImportedChat | null {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const messages: ImportedMessage[] = [];
  let cur: ImportedMessage | null = null;
  const flush = () => {
    if (cur && cur.content.trim()) {
      cur.content = cur.content.trim();
      const prev = messages[messages.length - 1];
      if (prev && prev.role === cur.role) prev.content += "\n\n" + cur.content;
      else messages.push(cur);
    }
    cur = null;
  };
  for (const line of lines) {
    const h = header(line);
    if (h) {
      flush();
      cur = { role: h.role, content: h.rest };
    } else if (cur) {
      const c: ImportedMessage = cur;
      c.content += (c.content ? "\n" : "") + line;
    }
    // 第一個標記之前的文字（分享頁的標題、按鈕文字）略過
  }
  flush();
  if (!messages.length) {
    // 找不到發言標記：整段當成一則回答
    const all = text.trim();
    if (!all) return null;
    messages.push({ role: "assistant", content: all });
  }
  return {
    title: (opt.title?.trim() || titleOf(messages)).slice(0, 60),
    origin: "paste",
    origin_url: opt.url?.trim() || null,
    messages,
  };
}

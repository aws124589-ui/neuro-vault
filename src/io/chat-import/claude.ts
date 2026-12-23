/**
 * Claude 的匯出檔（設定 → 隱私 → 匯出資料，zip 裡的 conversations.json）。
 * 格式沒有官方文件：每段對話有 chat_messages，sender 是 human 或 assistant；
 * 新版的內容在 content（區塊陣列），舊版只有 text。只搬文字區塊，思考過程、工具呼叫不搬。
 */
import type { ImportedChat, ImportedMessage } from "./types";
import { titleOf, toMs } from "./types";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

export function isClaude(data: unknown): boolean {
  return Array.isArray(data) && data.length > 0 && isObj(data[0]) && Array.isArray(data[0].chat_messages);
}

function textOf(m: Obj): string {
  if (Array.isArray(m.content) && m.content.length) {
    const t = m.content
      .filter((c): c is Obj => isObj(c) && c.type === "text" && typeof c.text === "string")
      .map((c) => c.text as string)
      .join("\n\n")
      .trim();
    if (t) return t;
  }
  let text = typeof m.text === "string" ? m.text.trim() : "";
  // 使用者附上的檔案：只留下檔名
  const files = [...(Array.isArray(m.attachments) ? m.attachments : []), ...(Array.isArray(m.files) ? m.files : [])]
    .filter(isObj)
    .map((f) => String(f.file_name ?? "").trim())
    .filter(Boolean);
  if (files.length) text += `${text ? "\n" : ""}〔${files.join("、")}〕`;
  return text;
}

function parseOne(conv: Obj): ImportedChat | null {
  if (!Array.isArray(conv.chat_messages)) return null;
  const messages: ImportedMessage[] = [];
  for (const m of conv.chat_messages.filter(isObj)) {
    const role = m.sender === "human" ? "user" : m.sender === "assistant" ? "assistant" : null;
    if (!role) continue;
    const content = textOf(m);
    if (!content) continue;
    const prev = messages[messages.length - 1];
    if (prev && prev.role === role) {
      prev.content += "\n\n" + content;
      continue;
    }
    messages.push({ role, content, created_at: toMs(m.created_at) });
  }
  if (!messages.length) return null;
  return {
    title: String(conv.name ?? "").trim().slice(0, 60) || titleOf(messages),
    origin: "claude",
    origin_id: typeof conv.uuid === "string" ? conv.uuid : null,
    created_at: toMs(conv.created_at),
    updated_at: toMs(conv.updated_at),
    messages,
  };
}

export function parseClaude(data: unknown): ImportedChat[] {
  return (Array.isArray(data) ? data : []).filter(isObj).map(parseOne).filter((c): c is ImportedChat => !!c);
}

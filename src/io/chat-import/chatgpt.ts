/**
 * ChatGPT 的匯出檔（設定 → 資料控制 → 匯出資料，zip 裡的 conversations.json）。
 * 格式沒有官方文件：每段對話的訊息是一棵樹（mapping），從 current_node 往上走到根就是畫面上看到的那條分支。
 * 只搬使用者與 AI 給使用者看的文字；系統訊息、工具呼叫、思考過程、隱藏的訊息不搬，圖片留下記號。
 */
import { IMAGE_MARK, type ImportedChat, type ImportedMessage, titleOf, toMs } from "./types";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

/** 不搬的內容種類（思考過程、瀏覽工具的畫面…） */
const SKIP_TYPES = new Set(["thoughts", "reasoning_recap", "user_editable_context", "tether_browsing_display", "tether_quote", "system_error", "execution_output", "computer_output"]);

export function isChatGpt(data: unknown): boolean {
  return Array.isArray(data) && data.length > 0 && isObj(data[0]) && isObj(data[0].mapping);
}

function textOf(content: Obj): string {
  const type = String(content.content_type ?? "text");
  if (SKIP_TYPES.has(type)) return "";
  if (type === "code") return typeof content.text === "string" ? "```\n" + content.text + "\n```" : "";
  const parts = Array.isArray(content.parts) ? content.parts : typeof content.text === "string" ? [content.text] : [];
  return parts
    .map((p) => (typeof p === "string" ? p : isObj(p) && String(p.content_type ?? "").includes("image") ? IMAGE_MARK : ""))
    .filter((s) => s.trim())
    .join("\n")
    .trim();
}

/** 畫面上看到的那條分支（根 → current_node） */
function branch(mapping: Obj, current: unknown): Obj[] {
  let id = typeof current === "string" && isObj(mapping[current]) ? current : null;
  if (!id) {
    // 沒有 current_node：從根開始，每一層走最後一個分支
    const root = Object.keys(mapping).find((k) => isObj(mapping[k]) && !(mapping[k] as Obj).parent);
    id = root ?? null;
    while (id) {
      const kids = (mapping[id] as Obj).children;
      const next = Array.isArray(kids) ? kids[kids.length - 1] : null;
      if (typeof next !== "string" || !isObj(mapping[next])) break;
      id = next;
    }
  }
  const out: Obj[] = [];
  const seen = new Set<string>();
  while (id && !seen.has(id)) {
    seen.add(id);
    const n = mapping[id] as Obj;
    out.push(n);
    id = typeof n.parent === "string" && isObj(mapping[n.parent]) ? n.parent : null;
  }
  return out.reverse();
}

function parseOne(conv: Obj): ImportedChat | null {
  if (!isObj(conv.mapping)) return null;
  const messages: ImportedMessage[] = [];
  for (const node of branch(conv.mapping, conv.current_node)) {
    const m = node.message;
    if (!isObj(m) || !isObj(m.author) || !isObj(m.content)) continue;
    const role = m.author.role;
    if (role !== "user" && role !== "assistant") continue;
    const meta = isObj(m.metadata) ? m.metadata : {};
    if (meta.is_visually_hidden_from_conversation) continue;
    // 送給工具（python、瀏覽…）的訊息不是給使用者看的
    if (typeof m.recipient === "string" && m.recipient !== "all") continue;
    const content = textOf(m.content);
    if (!content) continue;
    const prev = messages[messages.length - 1];
    // 同一個人連續好幾則（例如 AI 分段輸出）合成一則
    if (prev && prev.role === role) {
      prev.content += "\n\n" + content;
      continue;
    }
    messages.push({
      role,
      content,
      ai_model: role === "assistant" && typeof meta.model_slug === "string" ? meta.model_slug : null,
      created_at: toMs(m.create_time),
    });
  }
  if (!messages.length) return null;
  const id = conv.conversation_id ?? conv.id;
  return {
    title: String(conv.title ?? "").trim().slice(0, 60) || titleOf(messages),
    origin: "chatgpt",
    origin_id: typeof id === "string" ? id : null,
    created_at: toMs(conv.create_time),
    updated_at: toMs(conv.update_time),
    messages,
  };
}

export function parseChatGpt(data: unknown): ImportedChat[] {
  return (Array.isArray(data) ? data : []).filter(isObj).map(parseOne).filter((c): c is ImportedChat => !!c);
}

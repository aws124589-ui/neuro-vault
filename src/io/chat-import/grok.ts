/**
 * Grok 的匯出檔（zip 裡的 export_data/<使用者 id>/prod-grok-backend.json）。
 * 格式沒有官方文件，照使用者的真實匯出檔（2026-10）寫的：
 * 最外層是 {"conversations":[...]}（Rust 的 chat_export::scan 切出每個元素），每個元素是 {conversation, responses}；
 * responses 是 {response:{_id, message, sender, create_time:{$date:{$numberLong}}, parent_response_id, model}}。
 * sender 有 human、assistant、ASSISTANT、grok-4 幾種寫法，human 以外都當成 AI。
 * 重新回答會形成分支：從最後一則（leaf_response_id，沒有時用最晚的末端）沿 parent_response_id 走回去；沒有分支時依時間排。
 * 思考過程、搜尋結果不搬；附件只有 id，留下記號。
 */
import { IMAGE_MARK, type ImportedChat, type ImportedMessage, titleOf, toMs } from "./types";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

export function isGrok(data: unknown): boolean {
  return Array.isArray(data) && data.length > 0 && isObj(data[0]) && isObj(data[0].conversation) && Array.isArray(data[0].responses);
}

/** {$date:{$numberLong:"…"}}、{$date:…}、數字或 ISO 字串 → 毫秒 */
function timeOf(v: unknown): number | null {
  if (isObj(v) && "$date" in v) {
    const d = v.$date;
    if (isObj(d) && "$numberLong" in d) {
      const n = Number(d.$numberLong);
      return Number.isFinite(n) ? n : null;
    }
    return toMs(d);
  }
  return toMs(v);
}

/** 這段對話要搬的回應（依順序） */
function threadOf(conv: Obj, rs: Obj[]): Obj[] {
  const at = (r: Obj) => timeOf(r.create_time) ?? 0;
  const byId = new Map(rs.map((r) => [String(r._id ?? ""), r]));
  const parent = (r: Obj) => {
    const p = typeof r.parent_response_id === "string" ? byId.get(r.parent_response_id) : undefined;
    return p && p !== r ? p : undefined;
  };
  const kids = new Map<Obj, number>();
  for (const r of rs) {
    const p = parent(r);
    if (p) kids.set(p, (kids.get(p) ?? 0) + 1);
  }
  const sorted = [...rs].sort((a, b) => at(a) - at(b));
  // 沒有分支：依時間排（有些回應沒有 parent，沿著走會斷掉）
  if (![...kids.values()].some((n) => n > 1)) return sorted;
  const leaf =
    (typeof conv.leaf_response_id === "string" && byId.get(conv.leaf_response_id)) ||
    sorted.filter((r) => !kids.has(r)).pop() ||
    sorted[sorted.length - 1];
  const chain: Obj[] = [];
  const seen = new Set<Obj>();
  for (let r: Obj | undefined = leaf; r && !seen.has(r); r = parent(r)) {
    seen.add(r);
    chain.push(r);
  }
  return chain.reverse();
}

function textOf(r: Obj): string {
  let text = typeof r.message === "string" ? r.message.trim() : "";
  const files = Array.isArray(r.file_attachments) ? r.file_attachments.length : 0;
  if (files) text += `${text ? "\n" : ""}〔附件 ×${files}〕`;
  if (Array.isArray(r.generated_image_urls) && r.generated_image_urls.length) text += `${text ? "\n" : ""}${IMAGE_MARK}`;
  return text;
}

function parseOne(item: Obj): ImportedChat | null {
  const conv = isObj(item.conversation) ? item.conversation : null;
  if (!conv || !Array.isArray(item.responses)) return null;
  const rs = item.responses.map((x) => (isObj(x) && isObj(x.response) ? x.response : null)).filter((r): r is Obj => !!r);
  const messages: ImportedMessage[] = [];
  for (const r of threadOf(conv, rs)) {
    const sender = String(r.sender ?? "").toLowerCase();
    if (!sender) continue;
    const role = sender === "human" ? "user" : "assistant";
    const content = textOf(r);
    if (!content) continue;
    const prev = messages[messages.length - 1];
    if (prev && prev.role === role) {
      prev.content += "\n\n" + content;
      continue;
    }
    const model = role === "assistant" ? String(r.model ?? "").trim() || (sender.startsWith("grok") ? sender : "") : "";
    messages.push({ role, content, created_at: timeOf(r.create_time), ...(model ? { ai_model: model } : {}) });
  }
  if (!messages.length) return null;
  return {
    title: String(conv.title ?? "").trim().slice(0, 60) || titleOf(messages),
    origin: "grok",
    origin_id: typeof conv.id === "string" ? conv.id : null,
    created_at: toMs(conv.create_time),
    updated_at: toMs(conv.modify_time),
    messages,
  };
}

export function parseGrok(data: unknown): ImportedChat[] {
  return (Array.isArray(data) ? data : []).filter(isObj).map(parseOne).filter((c): c is ImportedChat => !!c);
}

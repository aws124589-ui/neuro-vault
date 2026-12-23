/**
 * Gemini 的匯出（Google Takeout → 我的活動 → Gemini 應用程式，格式選 JSON）。
 * 格式沒有官方文件，照公開資料寫的、沒有用真實檔案測過：
 * 每筆紀錄是一次提問與回答（title 是「Prompted ＋提問」，回答是 safeHtmlItem 裡的 HTML），沒有對話 id。
 * 所以依時間把相隔 30 分鐘內的紀錄合成一段對話；origin_id 用第一筆的時間代替。
 */
import { htmlText } from "./paste-html";
import { IMAGE_MARK, type ImportedChat, type ImportedMessage, titleOf, toMs } from "./types";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

/** 相隔多久以內算同一段對話 */
export const SESSION_GAP = 30 * 60 * 1000;
/** 提問前面的動作文字（依介面語言不同）；清單驅動，遇到新的寫法加一筆 */
const PROMPT_PREFIX = [/^Prompted\s+/i, /^已提示[：:]?\s*/, /^已傳送提示[：:]?\s*/, /^提示[：:]\s*/, /^已提问[：:]?\s*/, /^プロンプト[：:]?\s*/];

const isRecord = (v: unknown) => isObj(v) && (String(v.header ?? "").includes("Gemini") || (Array.isArray(v.products) && v.products.some((p) => String(p).includes("Gemini"))));

export function isGemini(data: unknown): boolean {
  return Array.isArray(data) && data.some(isRecord);
}

function answerOf(r: Obj): string {
  const items = Array.isArray(r.safeHtmlItem) ? r.safeHtmlItem.filter(isObj) : [];
  const parts = items.map((it) => (typeof it.html === "string" ? htmlText(new DOMParser().parseFromString(it.html, "text/html").body) : "")).filter(Boolean);
  return parts.join("\n\n").trim();
}

/** 一筆紀錄 → 提問與回答；不是提問的活動（回饋、建立 Gem…）回傳 null */
function turnOf(r: Obj): { at: number; q: string; a: string } | null {
  const at = toMs(r.time);
  if (at == null) return null;
  const title = String(r.title ?? "").trim();
  const prefix = PROMPT_PREFIX.find((re) => re.test(title));
  const a = answerOf(r);
  // 沒有認得的動作文字、也沒有回答：不是提問
  if (!prefix && !a) return null;
  let q = prefix ? title.replace(prefix, "").trim() : title;
  const files = (Array.isArray(r.attachedFiles) ? r.attachedFiles : []).map((f) => String(f)).filter(Boolean);
  if (files.length) q += `${q ? "\n" : ""}〔${files.join("、")}〕`;
  if (Array.isArray(r.imageFile) || r.imageFile) q += `${q ? "\n" : ""}${IMAGE_MARK}`;
  return q || a ? { at, q, a } : null;
}

export function parseGemini(data: unknown): ImportedChat[] {
  const turns = (Array.isArray(data) ? data : [])
    .filter(isRecord)
    .map((r) => turnOf(r as Obj))
    .filter((x): x is NonNullable<typeof x> => !!x)
    .sort((x, y) => x.at - y.at);
  const groups: (typeof turns)[] = [];
  for (const t of turns) {
    const g = groups[groups.length - 1];
    if (g && t.at - g[g.length - 1].at <= SESSION_GAP) g.push(t);
    else groups.push([t]);
  }
  return groups.map((g) => {
    const messages: ImportedMessage[] = [];
    for (const t of g) {
      if (t.q) messages.push({ role: "user", content: t.q, created_at: t.at });
      if (t.a) messages.push({ role: "assistant", content: t.a, created_at: t.at });
    }
    return {
      title: titleOf(messages),
      origin: "gemini" as const,
      origin_id: `gemini:${new Date(g[0].at).toISOString()}`,
      created_at: g[0].at,
      updated_at: g[g.length - 1].at,
      messages,
    };
  });
}

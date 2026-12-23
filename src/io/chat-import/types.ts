/**
 * 對話搬家：從其他 AI 搬進來的對話（和 Rust 的 store/chats.rs 的 ImportedChat 對應，規格 §2.8）。
 */
export type ChatOrigin = "chatgpt" | "claude" | "gemini" | "grok" | "paste";

export interface ImportedMessage {
  role: "user" | "assistant";
  content: string;
  /** AI 回答時的模型名稱（匯出檔有的話） */
  ai_model?: string | null;
  /** 毫秒 */
  created_at?: number | null;
}

export interface ImportedChat {
  title: string;
  origin: ChatOrigin;
  /** 原本服務裡的對話 id */
  origin_id?: string | null;
  /** 原本的網址（分享連結） */
  origin_url?: string | null;
  created_at?: number | null;
  updated_at?: number | null;
  messages: ImportedMessage[];
}

/** 圖片等無法搬的內容留下的記號 */
export const IMAGE_MARK = "〔圖片〕";

/** 沒有標題時，用第一則使用者訊息的開頭 */
export function titleOf(messages: ImportedMessage[], fallback = ""): string {
  const first = messages.find((m) => m.role === "user")?.content ?? messages[0]?.content ?? "";
  const line = first.split("\n").map((s) => s.trim()).find(Boolean) ?? "";
  return (line || fallback).slice(0, 60);
}

/** 秒或 ISO 字串 → 毫秒；看不懂時回傳 null */
export function toMs(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v > 1e12 ? Math.round(v) : Math.round(v * 1000);
  if (typeof v === "string" && v) {
    const t = Date.parse(v);
    return Number.isNaN(t) ? null : t;
  }
  return null;
}

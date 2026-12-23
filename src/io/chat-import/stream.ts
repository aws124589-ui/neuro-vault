/**
 * 大檔的對話清單（第 3 批）：後端把匯出檔切成一段一段，這裡一次拿一小批，
 * 用各家的解析器做出清單（只留標題、日期、則數、第一個問題），內容不留在記憶體；搬家時再重新讀勾選的那幾段。
 * 需要整份一起解析的來源（Gemini 要依時間把紀錄合成對話）例外：整份讀進來，清單直接帶著內容。
 */
import { UserError } from "../../doc/errors";
import { t as tr } from "../../i18n";
import { type ChatSource, SOURCES } from "./index";
import type { ChatOrigin, ImportedChat } from "./types";

/** 後端打開的匯出檔 */
export interface ExportReader {
  count: number;
  /** 第 start 段起的 n 段（已經 JSON.parse 好的元素） */
  items(start: number, n: number): Promise<unknown[]>;
}

/** 清單上的一段對話 */
export interface ChatEntry {
  title: string;
  /** 第一個問題（顯示與搜尋用） */
  first: string;
  count: number;
  model: string | null;
  created_at: number | null;
  updated_at: number | null;
  origin: ChatOrigin;
  origin_id: string | null;
  origin_url: string | null;
  /** 在匯出檔裡是第幾個元素；null 表示內容已經在 chat 裡 */
  elem: number | null;
  chat: ImportedChat | null;
  /** 已經搬過：所在分頁的名稱 */
  dup?: string;
}

/** 建清單時一次拿幾段 */
const BATCH = 200;

export function toEntry(c: ImportedChat, elem: number | null, keep: boolean): ChatEntry {
  const firstMsg = c.messages.find((m) => m.role === "user") ?? c.messages[0];
  return {
    title: c.title,
    first: (firstMsg?.content ?? "").replace(/\s+/g, " ").slice(0, 120),
    count: c.messages.length,
    model: c.messages.find((m) => m.ai_model)?.ai_model ?? null,
    created_at: c.created_at ?? null,
    updated_at: c.updated_at ?? null,
    origin: c.origin,
    origin_id: c.origin_id ?? null,
    origin_url: c.origin_url ?? null,
    elem,
    chat: keep ? c : null,
  };
}

/** 認出是哪一家、做出清單。progress(已處理, 全部) */
export async function buildIndex(r: ExportReader, progress: (done: number, total: number) => void): Promise<{ source: ChatSource; entries: ChatEntry[] }> {
  if (!r.count) throw new UserError(tr("cim.e.empty"));
  const sample = await r.items(0, 5);
  const source = SOURCES.find((s) => s.detect(sample));
  if (!source) throw new UserError(tr("cim.e.unknown"), tr("cim.e.unknown.tip"));
  const entries: ChatEntry[] = [];
  if (source.whole) {
    const all: unknown[] = [];
    for (let i = 0; i < r.count; i += BATCH) {
      all.push(...(await r.items(i, BATCH)));
      progress(Math.min(i + BATCH, r.count), r.count);
    }
    for (const c of source.parse(all)) entries.push(toEntry(c, null, true));
    return { source, entries };
  }
  for (let i = 0; i < r.count; i += BATCH) {
    const items = await r.items(i, BATCH);
    items.forEach((it, k) => {
      const c = source.parse([it])[0];
      if (c) entries.push(toEntry(c, i + k, false));
    });
    progress(Math.min(i + BATCH, r.count), r.count);
  }
  return { source, entries };
}

/**
 * 依序拿出勾選的對話（內容不在清單裡的重新讀），每湊滿 size 段交給 onBatch（例如寫進知識庫）。
 */
export async function loadChats(r: ExportReader | null, list: ChatEntry[], source: ChatSource | null, onBatch: (chats: ImportedChat[], done: number) => Promise<void>, size = 50): Promise<void> {
  let buf: ImportedChat[] = [];
  let done = 0;
  const flush = async () => {
    if (!buf.length) return;
    done += buf.length;
    const b = buf;
    buf = [];
    await onBatch(b, done);
  };
  for (let i = 0; i < list.length; ) {
    const e = list[i];
    if (e.chat || e.elem == null || !r || !source) {
      if (e.chat) buf.push(e.chat);
      i++;
    } else {
      // 連續的元素一次讀
      let j = i + 1;
      while (j < list.length && j - i < BATCH && list[j].elem === list[j - 1].elem! + 1 && !list[j].chat) j++;
      const items = await r.items(e.elem, j - i);
      for (const it of items) {
        const c = source.parse([it])[0];
        if (c) buf.push(c);
      }
      i = j;
    }
    if (buf.length >= size) await flush();
  }
  await flush();
}

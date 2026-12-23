/**
 * 對話的附檔：讀出內容給 AI 參考，並決定每一輪能放多少字。
 * 只存連結（規格 §2.8）：訊息只記錄檔名與路徑，重新打開對話時依路徑重新讀檔；讀出來的文字是快取。
 */
import type { PromptFile } from "../ai/chat";
import type { ChatFile } from "../data/types";
import { clip, type FileText, filesBudget, loadFile, splitBudget } from "../doc/file-text";
import { SLOW_PAGES } from "../doc/read";
import { settings } from "../state/settings";
import { t as tr } from "../i18n";

export interface Attached extends ChatFile {
  /** 讀出來的內容；undefined 表示還在讀，null 表示讀不到 */
  content?: FileText | null;
  error?: string;
  /** 讀檔中（讀完會 resolve，失敗也是） */
  loading?: Promise<void>;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** 開始讀檔（同一個路徑、大小的檔案只讀一次） */
export function startLoad(a: Attached, load: () => Promise<ArrayBuffer>, done?: () => void): Attached {
  a.loading = loadFile(`path:${a.path}:${a.size ?? ""}`, a.name, load, { cap: settings.get().ai.scanPages, pictures: true }).then(
    (c) => {
      a.content = c;
      a.error = undefined;
    },
    (e: Error) => {
      a.content = null;
      a.error = e.message;
    },
  );
  if (done) void a.loading.then(done);
  return a;
}

export const toChatFile = (a: Attached): ChatFile => ({ name: a.name, path: a.path, size: a.size });

/** 附檔的小標籤：檔名、字數或讀檔狀態；removable 時有 ✕ */
export function fileChip(a: Attached, removable = false, index = 0): string {
  const state =
    a.content === undefined
      ? tr("chat.file.reading")
      : a.content === null
        ? tr("chat.file.unreadable")
        : a.content.text
          ? tr("chat.file.chars", { n: a.content.text.length.toLocaleString() })
          : tr("chat.file.images", { n: a.content.images.length });
  return (
    `<span class="ch-file${a.content === null ? " bad" : ""}" title="${esc(a.error ? `${a.path}\n${a.error}` : a.path)}">📎 ${esc(a.name)}<small>${state}</small>` +
    (removable ? `<button type="button" data-unattach="${index}" title="${tr("common.remove")}">✕</button>` : "") +
    "</span>"
  );
}

/** 同一個檔案附了好幾次時只算一次 */
export function uniqueFiles(list: Attached[]): Attached[] {
  const seen = new Set<string>();
  return list.filter((a) => (seen.has(a.path) ? false : (seen.add(a.path), true)));
}

/**
 * 這一輪要給模型的檔案內容：文字依上下文長度分配字數（平均分，短的用不完的留給其他檔案）；
 * 圖片、掃描版 PDF、PDF 裡以圖片為主的頁給圖片：不設硬上限，設定 → AI 模型的「PDF 轉圖片」有限制頁數時最多那麼多張；
 * 圖片很多時 slow 為 true（參考範圍提醒可能很慢、可能超過上下文）。
 */
export function promptFiles(list: Attached[], ctx: number | null): { files: PromptFile[]; images: string[]; cut: boolean; slow: boolean } {
  const ok = uniqueFiles(list).filter((a) => a.content);
  const lens = ok.map((a) => a.content!.text.length);
  const quota = splitBudget(lens, filesBudget(ctx));
  const cap = settings.get().ai.scanPages;
  const all = ok.flatMap((a) => a.content!.images);
  const images = cap > 0 ? all.slice(0, cap) : all;
  return {
    files: ok.map((a, i) => ({ name: a.name, text: clip(a.content!.text, quota[i]) })),
    images,
    cut: ok.some((_, i) => lens[i] > quota[i]),
    slow: images.length >= SLOW_PAGES,
  };
}

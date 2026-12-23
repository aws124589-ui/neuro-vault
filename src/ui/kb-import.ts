/**
 * 個人知識庫：匯入檔案與資料夾。逐一讀檔、抽出文字（沿用 src/doc/read.ts），交給 Rust 切段存進知識庫；
 * 匯入完、嵌入模型選好時接著在背景建立索引。同時只跑一個，可以中途停止（已經匯入的留著）。
 * 同步資料夾（設定 kb.folder）：新的或改過的檔案匯入、檔案不在了就移除條目；程式啟動時與按「立即同步」時執行。
 */
import * as api from "../data/api";
import { kbReady } from "../ai/client";
import type { PickedFile } from "../data/types";
import { UserError } from "../doc/errors";
import { pageMark } from "../doc/pipeline";
import { type DocSource, readDocument } from "../doc/read";
import { t } from "../i18n";
import { noteFromJson } from "../ai/kb-note";
import { settings } from "../state/settings";
import { toast } from "./toast";
import { kbIndexAll, kbNotify, refreshKb } from "./kb";

/** 和 Rust 的 kb::MAX_FILE_BODY 相同 */
export const MAX_FILE_CHARS = 1_000_000;
/** 和 Rust 的 doc_commands::MAX_BYTES 相同 */
const MAX_BYTES = 30 * 1024 * 1024;

export interface KbImportProgress {
  done: number;
  total: number;
  name: string;
}

export interface KbImportResult {
  added: number;
  updated: number;
  skipped: { name: string; path: string; reason: string }[];
  /** 資料夾裡格式不支援、沒有列入的檔案數 */
  unsupported: number;
  /** 資料夾的檔案超過上限，後面的沒有列入 */
  more: boolean;
  stopped: boolean;
  /** 同步資料夾：檔案已經不在、移除的條目數（不是同步時沒有） */
  removed?: number;
}

let running: KbImportProgress | null = null;
/** 這次執行期間略過的檔案與原因（路徑 → 原因；管理視窗的問題清單用） */
const skipReasons = new Map<string, string>();
export const kbSkipReason = (path: string): string | undefined => skipReasons.get(path);
let stop = false;
let last: KbImportResult | null = null;

/** 路徑在資料夾底下（和 Rust 的 kb_commands::under 相同：不分大小寫、斜線方向） */
export function inFolder(path: string, dir: string): boolean {
  const norm = (s: string) => s.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const d = norm(dir);
  return !!d && norm(path).startsWith(d + "/");
}

export const kbImporting = (): KbImportProgress | null => running;
export const kbImportResult = (): KbImportResult | null => last;

/** 抽出的文字：PDF 每頁、投影片每張前面加上頁碼標記，查到時才知道出處在第幾頁。沒有文字（圖片、掃描版 PDF）回傳空字串 */
export function docText(src: DocSource): string {
  if (src.kind !== "text" || src.scanned) return "";
  return src.units
    .filter((u) => u.text.trim())
    .map((u) => (u.loc_kind !== "none" && u.n != null ? `${pageMark(u.loc_kind, u.n)}\n${u.text.trim()}` : u.text.trim()))
    .join("\n\n");
}

async function one(f: PickedFile): Promise<"added" | "updated"> {
  if (f.size > MAX_BYTES) throw new UserError(t("kb.imp.big", { mb: 30 }));
  const src = await readDocument(f.name, await api.docs.read(f.token), () => {});
  let text = docText(src);
  // 本程式寫出去的 JSON 筆記檔：只取標題與內文
  if (/\.json$/i.test(f.name)) text = noteFromJson(text) ?? text;
  if (!text.trim()) throw new UserError(t("kb.imp.noText"));
  if (text.length > MAX_FILE_CHARS) throw new UserError(t("kb.imp.long", { n: MAX_FILE_CHARS.toLocaleString() }));
  const e = await api.kb.addFile(f.token, text);
  return e.created_at === e.updated_at ? "added" : "updated";
}

/** 匯入一批選好的檔案（folder：從資料夾找到的，帶著略過的數量；removed：同步時移除的條目數） */
export async function kbImport(files: PickedFile[], folder?: { unsupported: number; more: boolean; removed?: number }): Promise<KbImportResult | null> {
  if (running || (!files.length && !folder)) return null;
  stop = false;
  const res: KbImportResult = { added: 0, updated: 0, skipped: [], unsupported: folder?.unsupported ?? 0, more: folder?.more ?? false, stopped: false, removed: folder?.removed };
  running = { done: 0, total: files.length, name: "" };
  last = null;
  kbNotify();
  try {
    for (const f of files) {
      if (stop) {
        res.stopped = true;
        break;
      }
      running.name = f.name;
      kbNotify();
      try {
        res[await one(f)]++;
      } catch (e) {
        const err = e as Error;
        const reason = err.message + (e instanceof UserError && e.tip ? `（${e.tip}）` : "");
        res.skipped.push({ name: f.name, path: f.path, reason });
        skipReasons.set(f.path, reason);
        // 檔案本身的問題（沒有文字、太大）：記下狀態，同步時檔案沒改就不再重試
        if (e instanceof UserError) await api.kb.skipFile(f.token).catch(() => {});
      }
      running.done++;
      kbNotify();
    }
  } finally {
    running = null;
    last = res;
    await refreshKb().catch(() => kbNotify());
  }
  if (kbReady() && res.added + res.updated) void kbIndexAll(true);
  return res;
}

export function kbStopImport(): void {
  stop = true;
}

/** 選擇檔案（可以多選）後匯入；取消時什麼都不做。對話框一開始在同步資料夾 */
export async function kbImportFiles(): Promise<KbImportResult | null> {
  if (running) return null;
  return kbImport(await api.kb.pickFiles(settings.get().kb.folder));
}

/** 選擇資料夾後匯入裡面（含子資料夾）能匯入的檔案 */
export async function kbImportFolder(): Promise<KbImportResult | null> {
  if (running) return null;
  const scan = await api.kb.pickFolder(settings.get().kb.folder);
  return scan ? kbImport(scan.files, scan) : null;
}

/**
 * 同步資料夾：新的或改過的檔案匯入、檔案不在了就移除條目（從清單手動刪掉、檔案沒改過的不會再加回來）。
 * quiet：程式啟動時自動同步，沒有變動就不提示；資料夾找不到時提示但不移除任何條目。
 */
export async function kbSync(quiet = false): Promise<KbImportResult | null> {
  const folder = settings.get().kb.folder;
  if (running || !folder) return null;
  let scan;
  try {
    scan = await api.kb.syncScan(folder, settings.get().kb.exclude);
  } catch (e) {
    toast(t("kb.sync.e", { err: (e as Error).message }));
    return null;
  }
  const removed = scan.removed.length ? await api.kb.syncRemove(scan.removed) : 0;
  if (quiet && !scan.files.length && !removed) return null;
  const res = await kbImport(scan.files, { unsupported: scan.unsupported, more: scan.more, removed });
  if (res && (!quiet || res.added + res.updated + (res.removed ?? 0)))
    toast(t("kb.sync.done", { added: res.added, updated: res.updated, removed: res.removed ?? 0, skipped: res.skipped.length }));
  return res;
}

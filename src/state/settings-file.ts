/**
 * 設定檔的匯出與匯入（docs/data-format.md §4.1）。
 * 不帶走：閒置自動鎖定（安全設定）、授權給 AI 的分頁、個人知識庫的同步資料夾（這台電腦的路徑）。
 * 機密本來就不在設定裡（API 金鑰在認證管理員、密碼在知識庫）。
 */
import { sanitize } from "./persist-settings";
import type { Settings } from "./settings";

export const SETTINGS_FORMAT = "neurovault-settings";

/** 匯出的 JSON 文字 */
export function exportSettings(s: Settings, app: string, now = new Date()): string {
  const { autoLock: _lock, aiAuthorized: _auth, aiSetupSeen: _seen, ...rest } = s;
  const out = { ...rest, kb: { ...rest.kb, folder: "" } };
  return JSON.stringify({ format: SETTINGS_FORMAT, version: 1, app, exported_at: now.toISOString(), settings: out }, null, 2);
}

/** 讀入的設定檔 → 要套用的設定（已驗證，排除的欄位保留目前的值）；格式不對時回傳 null */
export function importSettings(text: string, cur: Settings): Partial<Settings> | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (r.format !== SETTINGS_FORMAT || !r.settings || typeof r.settings !== "object") return null;
  const out = sanitize(r.settings);
  delete out.autoLock;
  delete out.aiAuthorized;
  delete out.aiSetupSeen;
  if (out.kb) out.kb = { ...out.kb, folder: cur.kb.folder };
  return out;
}

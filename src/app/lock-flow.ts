/**
 * 密碼鎖的操作流程：輸入密碼、呼叫 Rust、重新載入畫面。
 * 加解密都在 Rust 端；這裡負責「什麼時候要問密碼」與「上鎖後把畫面上的明文清掉」。
 */
import * as api from "../data/api";
import type { LockStatus } from "../data/types";
import { ask } from "../ui/dialog";
import { type Level, promptPassword } from "../ui/password-prompt";
import { sfx } from "../ui/sound";
import { toast } from "../ui/toast";
import { t as tr } from "../i18n";

export interface LockHooks {
  /** 上鎖前先把還沒存的修改寫回 */
  flush(): Promise<void>;
  /** 這些分頁的明文不能再留在前端：清掉它們的復原紀錄、放開目前分頁 */
  forgetPlaintext(tabIds: string[]): void;
  /** 重新讀取分頁並載入目前分頁 */
  reload(): Promise<void>;
  tabName(id: string): string;
  /** 分頁裡有沒有外部檔案的附件（上鎖時提醒：外部檔案本身不會被加密） */
  hasExternalFiles(id: string): Promise<boolean>;
  /** 從這個分頁寫入個人知識庫幾筆（加密時會一起移除，先告訴使用者） */
  kbCount(id: string): Promise<number>;
}

let hooks: LockHooks;
let status: LockStatus = { has_password: false, level: null, unlocked: [] };

export function initLockFlow(h: LockHooks): void {
  hooks = h;
}

export async function refreshLockStatus(): Promise<LockStatus> {
  status = await api.lock.status();
  return status;
}

export function lockStatus(): LockStatus {
  return status;
}

const level = (): Level => (status.level === "strong" ? "strong" : "basic");

/**
 * 需要金鑰時才問密碼：已經有分頁解鎖中（這次已驗證過）就不用再問。
 * always：高風險操作（永久解除保護、刪除加密分頁），即使已經解鎖也一律要輸入密碼。
 */
async function withPassword(title: string, run: (pw: string | null) => Promise<void>, always = false): Promise<boolean> {
  if (status.unlocked.length && !always) {
    await run(null);
    return true;
  }
  const pw = await promptPassword({
    title,
    level: level(),
    validate: async (p) => {
      try {
        await run(p);
        return null;
      } catch (e) {
        return (e as Error).message;
      }
    },
  });
  return pw !== null;
}

/** 解鎖（暫時檢視）。 */
export async function unlockTab(id: string): Promise<void> {
  const ok = await withPassword(tr("lf.unlock", { name: hooks.tabName(id) }), (pw) => api.lock.unlock(id, pw));
  if (!ok) return;
  await refreshLockStatus();
  await hooks.reload();
  toast(tr("lf.unlocked", { name: hooks.tabName(id) }));
  sfx("unlock");
}

/** 重新鎖上一個解鎖中的分頁。 */
export async function relockTab(id: string): Promise<void> {
  await hooks.flush();
  await api.lock.relock(id);
  hooks.forgetPlaintext([id]);
  await refreshLockStatus();
  await hooks.reload();
  toast(tr("lf.relocked", { name: hooks.tabName(id) }));
  sfx("lock");
}

/** 全部鎖上（手動或閒置自動鎖定）。 */
export async function lockAllTabs(reason?: string): Promise<void> {
  if (!status.unlocked.length) return;
  const ids = [...status.unlocked];
  await hooks.flush();
  await api.lock.lockAll();
  hooks.forgetPlaintext(ids);
  await refreshLockStatus();
  await hooks.reload();
  toast(reason ?? tr("lf.lockedAll"));
  // 閒置自動鎖定（有 reason）時使用者不在電腦前，不出聲
  if (!reason) sfx("lock");
}

/** 個人知識庫裡有從這些分頁寫入的條目：加密時會移除（否則留下明文副本），先確認。取消時回傳 false */
async function confirmKb(ids: string[]): Promise<boolean> {
  let n = 0;
  for (const id of ids) n += await hooks.kbCount(id).catch(() => 0);
  if (!n) return true;
  return ask({ title: tr("lf.kb.title"), msg: tr("lf.kb.msg", { n }), ok: tr("lf.kb.ok") });
}

/** 把分頁設成受保護（加密）。還沒有密碼時先引導設定。 */
export async function protectTab(id: string): Promise<void> {
  if (!status.has_password) {
    toast(tr("tab.needPw"));
    return;
  }
  if (await hooks.hasExternalFiles(id)) {
    const go = await ask({
      title: tr("lf.external.title"),
      msg: tr("lf.external.msg"),
      ok: tr("lf.external.ok"),
    });
    if (!go) return;
  }
  if (!(await confirmKb([id]))) return;
  await hooks.flush();
  const ok = await withPassword(tr("lf.lock", { name: hooks.tabName(id) }), (pw) => api.lock.protect(id, pw));
  if (!ok) return;
  hooks.forgetPlaintext([id]);
  await refreshLockStatus();
  await hooks.reload();
  toast(tr("lf.locked", { name: hooks.tabName(id) }));
  sfx("lock");
}

/**
 * 一次加密好幾個分頁（分頁管理的批量按鈕；呼叫端先挑掉已經受保護的）：密碼只問一次。回傳加密了幾個。
 * 和 protectTab 一樣，有外部檔案的附件時先提醒一次。
 */
export async function protectTabs(ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  if (!status.has_password) {
    toast(tr("tab.needPw"));
    return 0;
  }
  let external = false;
  for (const id of ids) if (await hooks.hasExternalFiles(id)) external = true;
  if (external && !(await ask({ title: tr("lf.external.title"), msg: tr("lf.external.msg"), ok: tr("lf.external.ok") }))) return 0;
  if (!(await confirmKb(ids))) return 0;
  await hooks.flush();
  let done = 0;
  // 密碼錯時第一個就失敗，不會加密到一半
  const ok = await withPassword(tr("lf.lockN", { n: ids.length }), async (pw) => {
    for (const id of ids.slice(done)) {
      await api.lock.protect(id, pw);
      done++;
    }
  });
  if (done) {
    hooks.forgetPlaintext(ids.slice(0, done));
    await refreshLockStatus();
    await hooks.reload();
  }
  return ok ? done : 0;
}

/** 一次永久解除好幾個分頁的保護（先確認一次，密碼只問一次）。回傳解除了幾個。 */
export async function unprotectTabs(ids: string[], names: string): Promise<number> {
  if (!ids.length) return 0;
  const go = await ask({ title: tr("lf.unprotect.title"), msg: tr("lf.unprotectN.msg", { names, n: ids.length }), ok: tr("lf.unprotect.ok"), danger: true });
  if (!go) return 0;
  await hooks.flush();
  let done = 0;
  const ok = await withPasswordAlways(tr("lf.unprotectN", { n: ids.length }), async (pw) => {
    for (const id of ids.slice(done)) {
      await api.lock.unprotect(id, pw);
      done++;
    }
  });
  if (done) {
    hooks.forgetPlaintext(ids.slice(0, done));
    await refreshLockStatus();
    await hooks.reload();
  }
  return ok ? done : 0;
}

/** 新建的空白分頁：加密後直接以解鎖狀態開啟（不用再輸入一次密碼）。取消時回傳 false。 */
export async function protectNewTab(id: string): Promise<boolean> {
  await hooks.flush();
  const ok = await withPassword(tr("lf.newEnc", { name: hooks.tabName(id) }), async (pw) => {
    await api.lock.protect(id, pw);
    await api.lock.unlock(id, pw);
  });
  if (!ok) return false;
  await refreshLockStatus();
  await hooks.reload();
  toast(tr("lf.newEnc.done"));
  return true;
}

/** 高風險操作：一律問密碼（密碼錯時對話框留著，可以再試）。run 成功才算通過。 */
export function withPasswordAlways(title: string, run: (pw: string) => Promise<void>): Promise<boolean> {
  return withPassword(title, (pw) => run(pw ?? ""), true);
}

/** 永久解除保護（內容以明文寫回）。 */
export async function unprotectTab(id: string): Promise<void> {
  const go = await ask({
    title: tr("lf.unprotect.title"),
    msg: tr("lf.unprotect.msg", { name: hooks.tabName(id) }),
    ok: tr("lf.unprotect.ok"),
    danger: true,
  });
  if (!go) return;
  await hooks.flush();
  const ok = await withPasswordAlways(tr("lf.unprotect", { name: hooks.tabName(id) }), (pw) => api.lock.unprotect(id, pw));
  if (!ok) return;
  hooks.forgetPlaintext([id]);
  await refreshLockStatus();
  await hooks.reload();
  toast(tr("lf.unprotected", { name: hooks.tabName(id) }));
}

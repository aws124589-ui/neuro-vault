/**
 * 密碼管理視窗：設定密碼（選擇加密等級）、分頁保護開關、鎖定全部、變更密碼／等級、移除密碼、閒置自動鎖定。
 */
import { lockAllTabs, lockStatus, protectTab, refreshLockStatus, unprotectTab } from "../app/lock-flow";
import * as api from "../data/api";
import type { Tab } from "../data/types";
import { settings, AUTO_LOCK_MAX } from "../state/settings";
import { ask } from "./dialog";
import { $ } from "./dom";
import { type Level, levelRule, promptPassword } from "./password-prompt";
import { toast } from "./toast";
import { t as tr } from "../i18n";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

const levelName = (l: Level) => tr(l === "basic" ? "lm.level.basic" : "lm.level.strong");



let tabsProvider: () => Tab[] = () => [];

/** 設定頁切到「密碼與鎖定」時：重新讀取狀態並畫出內容 */
export async function showLockManager(): Promise<void> {
  await refreshLockStatus();
  render();
}

function render() {
  const st = lockStatus();
  let h = "";
  if (!st.has_password) {
    h +=
      `<div class="lm-empty"><div class="lm-big">🔒</div><div>${tr("lm.none")}</div><small>${tr("lm.none.sub")}</small></div>` +
      tr("lm.table") +
      `<div class="lm-warn">${tr("lm.forget")}</div>` +
      `<div class="lm-actions"><button type="button" class="lm-btn" data-lm="setup" data-level="basic">${tr("lm.setup.basic")}</button>` +
      `<button type="button" class="lm-btn primary" data-lm="setup" data-level="strong">${tr("lm.setup.strong")}</button></div>`;
  } else {
    const lv = (st.level ?? "basic") as Level;
    const autoLock = settings.get().autoLock;
    h += `<div class="lm-sec"><div class="lm-label">${tr("lm.current")}</div><div class="lm-level">${levelName(lv)}</div></div>`;
    h +=
      `<div class="lm-sec"><div class="lm-label">${tr("lm.tabs")}</div><div class="lm-tabs">` +
      tabsProvider()
        .map((t) => {
          const tag = !t.locked ? "" : st.unlocked.includes(t.id) ? `<em class="ul">${tr("lm.tag.open")}</em>` : `<em class="lk">${tr("lm.tag.locked")}</em>`;
          return `<label class="lm-tab"><span>${esc(t.name)}${tag}</span><input type="checkbox" data-prot="${t.id}"${t.locked ? " checked" : ""}><i class="sw"></i></label>`;
        })
        .join("") +
      "</div></div>";
    h +=
      `<div class="lm-sec"><div class="lm-label">${tr("lm.auto")}</div><div class="lm-min">` +
      `<input type="number" id="lmAuto" min="0" max="${AUTO_LOCK_MAX}" step="1" value="${autoLock}"><span>${tr("lm.auto.unit", { max: AUTO_LOCK_MAX })}</span></div></div>`;
    h +=
      '<div class="lm-actions">' +
      `<button type="button" class="lm-btn" data-lm="lockall"${st.unlocked.length ? "" : " disabled"}>${tr("lm.lockAll")}</button>` +
      `<button type="button" class="lm-btn" data-lm="change">${tr("lm.change")}</button>` +
      `<button type="button" class="lm-btn danger" data-lm="remove">${tr("lm.remove")}</button></div>`;
  }
  $("lmBody").innerHTML = h;
}

/** 輸入兩次新密碼。回傳密碼；取消時回傳 null。 */
async function askNewPassword(level: Level, title: string): Promise<string | null> {
  const first = await promptPassword({ title, sub: levelRule(level), level });
  if (!first) return null;
  return promptPassword({
    title: tr("lm.confirm.title"),
    sub: tr("lm.confirm.sub"),
    level,
    validate: (p) => (p === first ? null : tr("lm.confirm.mismatch")),
  });
}

async function setup(level: Level) {
  const pw = await askNewPassword(level, tr("lm.setup.title", { level: levelName(level) }));
  if (!pw) return;
  await api.lock.setPassword(level, pw);
  toast(tr("lm.setup.done"));
}

async function change() {
  const cur = (lockStatus().level ?? "basic") as Level;
  let old = "";
  const okOld = await promptPassword({
    title: tr("lm.change.title"),
    sub: tr("lm.change.sub"),
    level: cur,
    validate: (p) => {
      old = p;
      return null;
    },
  });
  if (!okOld) return;
  const switchLevel = await ask({
    title: tr("lm.switch.title"),
    msg: tr("lm.switch.msg", { cur: levelName(cur), next: levelName(cur === "basic" ? "strong" : "basic") }),
    ok: tr("lm.switch.ok"),
    cancelText: tr("lm.switch.keep"),
  });
  const next: Level = switchLevel ? (cur === "basic" ? "strong" : "basic") : cur;
  const pw = await askNewPassword(next, tr("lm.new.title", { level: levelName(next) }));
  if (!pw) return;
  await api.lock.changePassword(old, next, pw);
  toast(tr("lm.change.done"));
}

async function remove() {
  if (tabsProvider().some((t) => t.locked)) return toast(tr("lm.remove.locked"));
  const cur = (lockStatus().level ?? "basic") as Level;
  const go = await ask({ title: tr("lm.remove.title"), msg: tr("lm.remove.msg"), ok: tr("lm.remove.ok"), danger: true });
  if (!go) return;
  await promptPassword({
    title: tr("lm.remove.title"),
    sub: tr("lm.remove.sub"),
    level: cur,
    validate: async (p) => {
      try {
        await api.lock.removePassword(p);
        return null;
      } catch (e) {
        return (e as Error).message;
      }
    },
  });
}

export function initLockManager(tabs: () => Tab[], changed: () => Promise<void>): void {
  tabsProvider = tabs;
  const run = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      toast((e as Error).message);
    }
    await changed();
    await refreshLockStatus();
    render();
  };
  $("lmBody").addEventListener("click", (e) => {
    const b = (e.target as Element).closest<HTMLElement>("[data-lm]");
    if (!b) return;
    const a = b.dataset.lm;
    if (a === "setup") void run(setup(b.dataset.level as Level));
    else if (a === "change") void run(change());
    else if (a === "remove") void run(remove());
    else if (a === "lockall") void run(lockAllTabs());
  });
  $("lmBody").addEventListener("change", (e) => {
    const t = e.target as HTMLInputElement | HTMLSelectElement;
    if (t.id === "lmAuto") {
      // 整數分鐘，0 = 不自動鎖定；超出範圍或不是數字時改回最接近的值
      const n = Math.round(Number(t.value));
      const v = Number.isFinite(n) ? Math.min(AUTO_LOCK_MAX, Math.max(0, n)) : settings.get().autoLock;
      t.value = String(v);
      return settings.set({ autoLock: v });
    }
    const id = (t as HTMLInputElement).dataset.prot;
    if (!id) return;
    // 開關先還原，等操作真的成功再由重新畫面反映
    const want = (t as HTMLInputElement).checked;
    (t as HTMLInputElement).checked = !want;
    void run(want ? protectTab(id) : unprotectTab(id));
  });
}

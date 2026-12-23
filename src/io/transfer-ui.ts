/** 工具列的「匯出」「匯入」：檔案對話框、確認、報告。 */
import { version as appVersion } from "../../package.json";
import * as api from "../data/api";
import type { ImportReport } from "../data/types";
import type { ImportMode } from "./legacy";
import { ask, choose } from "../ui/dialog";
import { type Level, promptPassword } from "../ui/password-prompt";
import { sfx } from "../ui/sound";
import { toast } from "../ui/toast";
import { convertImport } from "./legacy";
import { t as tr } from "../i18n";

export interface TransferHooks {
  /** 匯出或匯入前，先把還沒存的修改寫回 */
  flush(): Promise<void>;
  /** 匯入後：丟掉編輯器的暫存狀態與所有復原紀錄，重新載入分頁 */
  reloadAfterImport(): Promise<void>;
  /** 目前知識庫的密碼：沒有設定時是 null */
  passwordLevel(): Level | null;
  /** 目前受密碼保護的分頁名稱（取代匯入時警告） */
  protectedTabs(): string[];
}

const pad2 = (n: number) => String(n).padStart(2, "0");
function stamp() {
  const d = new Date();
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}`;
}

/** 匯出整個知識庫；給 tabIds 時只匯出那些分頁（檔案管理器的選範圍匯出） */
export async function exportJson(h: TransferHooks, tabIds: string[] | null = null): Promise<void> {
  await h.flush();
  const path = await api.transfer.exportJson(`neurovault-${tabIds ? "tabs-" : ""}${stamp()}.json`, tabIds);
  if (!path) return;
  toast(tabIds ? tr("io.exportedTabs", { n: tabIds.length, path }) : tr("io.exported", { path }));
  sfx("exported");
}

export async function importJson(h: TransferHooks): Promise<void> {
  await h.flush();
  const picked = await api.transfer.read();
  if (!picked) return;
  const [fileName, text] = picked;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(tr("io.badJson"));
  }
  const conv = convertImport(json, fileName, { now: Date.now(), newId: () => crypto.randomUUID(), appVersion });
  const f = conv.file;
  const what = tr("io.what", { tabs: f.tabs.length, nodes: f.nodes.length, links: f.relations.length });
  const from = conv.kind === "v4" || conv.kind === "tabs" ? "" : tr(conv.kind === "v3" ? "io.from.v3" : "io.from.single");
  // 完整備份：取代整個知識庫，或增量匯入（只加入知識庫裡還沒有的分頁，不動目前的資料）
  let mode: ImportMode | "merge" = conv.mode;
  // 取代會刪掉目前全部的分頁：目前有加密分頁時另外警告（§5.7）
  const mine = h.protectedTabs();
  const encWarn = mine.length ? tr("io.full.enc", { n: mine.length, names: mine.slice(0, 5).join(tr("common.listSep")) + (mine.length > 5 ? "…" : "") }) : "";
  const ok =
    conv.mode === "replace"
      ? await choose({
          title: tr("io.full.title"),
          msg: tr("io.full.msg", { name: fileName, from, what }) + encWarn,
          ok: tr("io.full.ok"),
          alt: tr("io.merge.ok"),
          danger: true,
        }).then((a) => {
          if (a === "alt") mode = "merge";
          return !!a;
        })
      : conv.kind === "tabs"
        ? await ask({ title: tr("io.single.title"), msg: tr("io.tabs.msg", { name: fileName, what, n: f.tabs.length }), ok: tr("io.single.ok") })
        : await ask({ title: tr("io.single.title"), msg: tr("io.single.msg", { name: fileName, from, tab: f.tabs[0]?.name ?? "", n: f.nodes.length }), ok: tr("io.single.ok") });
  if (!ok) return;
  const pw = await encryptedPasswords(h, f.crypto, f.tab_secrets?.length ?? 0, mode);
  if (!pw) return toast(tr(mode === "replace" ? "io.enc.replaceCancel" : "io.cancelled"));
  const report = await api.transfer.apply(f, mode, pw.backup, pw.current);
  await h.reloadAfterImport();
  sfx("imported");
  await showReport(report, conv.notes);
}

/**
 * 檔案裡有加密分頁時要的密碼（§5.7）：備份當時的密碼；加入或增量匯入而且目前有密碼時，再加上目前的密碼。
 * 取代匯入沒有備份的密碼就整個取消；加入時可以選擇略過加密分頁。回傳 null 表示取消匯入。
 */
async function encryptedPasswords(h: TransferHooks, crypto: unknown, n: number, mode: ImportMode | "merge"): Promise<{ backup: string | null; current: string | null } | null> {
  if (!n) return { backup: null, current: null };
  const level: Level = (crypto as { level?: string } | null)?.level === "strong" ? "strong" : "basic";
  const backup = await promptPassword({
    title: tr("io.enc.title"),
    sub: tr(mode === "replace" ? "io.enc.subReplace" : "io.enc.subAdd", { n }),
    level,
    validate: (p) => api.transfer.checkBackup(crypto, p).then(() => null, (e: Error) => e.message ?? String(e)),
  });
  if (backup === null) {
    if (mode === "replace") return null;
    const skip = await ask({ title: tr("io.enc.skipTitle"), msg: tr("io.enc.skipMsg", { n }), ok: tr("io.enc.skipOk") });
    return skip ? { backup: null, current: null } : null;
  }
  const mine = h.passwordLevel();
  if (mode === "replace" || !mine) return { backup, current: null };
  const current = await promptPassword({
    title: tr("io.enc.currentTitle"),
    sub: tr("io.enc.currentSub"),
    level: mine,
    validate: (p) => api.transfer.checkCurrent(p).then(() => null, (e: Error) => e.message ?? String(e)),
  });
  return current === null ? null : { backup, current };
}

async function showReport(r: ImportReport, notes: string[]) {
  const lines = [tr("io.report", { tabs: r.tabs, nodes: r.nodes, links: r.relations, att: r.attachments, cites: r.citations, chats: r.chats ?? 0 })];
  if (r.existing) lines.push(tr("io.report.existing", { n: r.existing }));
  if (r.kb_entries) lines.push(tr("io.report.kb", { n: r.kb_entries }));
  if (r.encrypted) lines.push(tr("io.report.enc", { n: r.encrypted }));
  const extra = [...notes, ...r.skipped];
  if (extra.length) {
    lines.push("", ...extra.slice(0, 10).map((s) => "・" + s));
    if (extra.length > 10) lines.push(tr("io.more", { n: extra.length - 10 }));
  }
  await ask({ title: tr("io.done.title"), msg: lines.join("\n"), ok: tr("io.done.ok"), cancel: false });
}

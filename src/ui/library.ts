/**
 * 檔案管理器：一個地方列出所有分頁的資料（筆記、文件、程式碼、對話、附件），也是分頁管理、個人知識庫、匯入匯出的總入口。
 * - 左側分類（清單登記在 library-rows.ts 的 CATS），右側清單：篩選、依分頁篩選、排序、單擊勾選、雙擊開啟、整批刪除
 * - 鎖定中（還沒解鎖）的分頁完全不列出，連數量都不顯示（Rust library_list 就不給）
 * - 分頁、知識庫兩項打開原本的管理視窗；只是換一種方式列出現有資料，不改資料格式
 */
import * as api from "../data/api";
import type { VaultUsage } from "../data/types";
import { lockStatus } from "../app/lock-flow";
import { type Key, lang, onLangChange, t as tr } from "../i18n";
import { ask } from "./dialog";
import { $ } from "./dom";
import { CATS, type CatId, type LibRow, type LibSort, buildLibRows, catCounts, filterLibRows, sortLibRows } from "./library-rows";
import { formatBytes } from "./tab-rows";
import { activeTab, allTabs, onTabsChanged } from "./tabs";
import { toast } from "./toast";

export interface LibraryHooks {
  /** 切到分頁並選取節點（視窗已經關掉） */
  gotoNode(tabId: string, nodeId: string): Promise<void>;
  /** 打開唯讀的原始對話（疊在這個視窗上面） */
  openChat(chatId: string): void;
  tabManager(): void;
  kbManager(): void;
  /** 匯出備份：null 是整個知識庫，否則只匯出這些分頁 */
  exportTabs(ids: string[] | null): void;
  importJson(): void;
  /** 刪除之前：目前分頁的編輯先存檔 */
  before(): Promise<void>;
  /** 刪除之後：這些分頁的內容變了（清掉復原紀錄；是目前的分頁時重新載入） */
  changed(tabIds: string[]): Promise<void>;
}

/** 分類清單，或「佔用空間」「匯入匯出」這種整頁的內容 */
type View = CatId | "usage" | "transfer";
const isPage = (v: View) => v === "usage" || v === "transfer";

/** 其他管理：打開原本的視窗或匯入匯出 */
const LINKS: { id: string; icon: string; label: Key; run: () => void }[] = [
  { id: "tabs", icon: "▤", label: "act.tabManager", run: () => hooks.tabManager() },
  { id: "kb", icon: "📚", label: "lib.l.kb", run: () => hooks.kbManager() },
  { id: "usage", icon: "💾", label: "lib.l.usage", run: () => setView("usage") },
  { id: "transfer", icon: "⇅", label: "lib.l.transfer", run: () => setView("transfer") },
];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const locale = () => (lang() === "en" ? "en-US" : "zh-TW");
const day = (ms: number) => new Date(ms).toLocaleDateString(locale(), { year: "numeric", month: "2-digit", day: "2-digit" });
const stamp = (ms: number) => new Date(ms).toLocaleString(locale(), { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

let hooks: LibraryHooks;
let rows: LibRow[] = [];
let view: View = "all";
let tabFilter = "";
let query = "";
/** 只看找不到檔案的附件 */
let missingOnly = false;
let usage: VaultUsage | null = null;
/** 看得到的分頁（鎖定中的不算），照分頁列的順序 */
let visTabs: { id: string; name: string }[] = [];
/** 匯入匯出頁勾選要匯出的分頁 */
const xfPicked = new Set<string>();
let sortKey: LibSort = "edited";
let sortDir: 1 | -1 = 1;
const picked = new Set<string>();
let busy = false;
let ticket = 0;

export const libraryOpen = () => $("libDlg").classList.contains("show");

export function openLibrary(): void {
  picked.clear();
  query = "";
  $<HTMLInputElement>("libFilter").value = "";
  $("libDlg").classList.add("show");
  void reload();
}

export function closeLibrary(): void {
  ticket++;
  $("libDlg").classList.remove("show");
}

function setView(v: View) {
  if (v === "usage") usage = null;
  missingOnly = false;
  view = v;
  picked.clear();
  render();
}

async function reload() {
  if (!libraryOpen()) return;
  const my = ++ticket;
  const lib = await api.library().catch((e: Error) => {
    toast(e.message);
    return { nodes: [], chats: [], sources: [] };
  });
  if (my !== ticket) return;
  // 鎖定中的分頁 Rust 不會給資料；分頁的篩選選單也不列（解鎖中的算看得到）
  const unlocked = new Set(lockStatus().unlocked);
  const tabs = allTabs().filter((t) => !t.locked || unlocked.has(t.id));
  rows = buildLibRows(lib, tabs);
  if (tabFilter && !tabs.some((t) => t.id === tabFilter)) tabFilter = "";
  const alive = new Set(rows.map((r) => r.key));
  for (const k of picked) if (!alive.has(k)) picked.delete(k);
  visTabs = tabs;
  for (const id of xfPicked) if (!tabs.some((t) => t.id === id)) xfPicked.delete(id);
  renderTabSelect(tabs);
  render();
}

function renderTabSelect(tabs: { id: string; name: string }[]) {
  const sel = $<HTMLSelectElement>("libTab");
  sel.innerHTML = `<option value="">${tr("lib.allTabs")}</option>` + tabs.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join("");
  sel.value = tabFilter;
}

const visible = () => (isPage(view) ? [] : sortLibRows(filterLibRows(rows, view as CatId, tabFilter, query, missingOnly), sortKey, sortDir));

function renderNav() {
  const n = catCounts(rows);
  $("libNav").innerHTML =
    CATS.map((c) => `<button type="button" class="lib-cat${view === c.id ? " on" : ""}" data-cat="${c.id}"><span>${c.icon}</span><b>${tr(c.label as Key)}</b><small>${n[c.id].toLocaleString(locale())}</small></button>`).join("") +
    `<div class="lib-sep">${tr("lib.other")}</div>` +
    LINKS.map((l) => `<button type="button" class="lib-cat${view === l.id ? " on" : ""}" data-link="${l.id}"><span>${l.icon}</span><b>${tr(l.label)}</b><small>${l.id === "tabs" || l.id === "kb" ? "↗" : ""}</small></button>`).join("");
}

/** 內容欄：節點是字數、對話是訊息數、附件是檔案大小（找不到時標出來） */
function sizeText(r: LibRow): string {
  if (r.kind === "source") {
    if (r.disk === "file") return formatBytes(r.size);
    if (r.disk === "dir") return tr("lib.disk.dir");
    if (r.disk === "missing") return tr("lib.disk.missing");
    return r.sub === "url" ? tr("lib.disk.url") : "—";
  }
  return tr(r.kind === "node" ? "lib.size.chars" : "lib.size.msgs", { n: r.size.toLocaleString(locale()) });
}

function iconOf(r: LibRow): string {
  if (r.kind === "source") return r.sub === "url" ? "🔗" : "📎";
  return CATS.find((c) => c.id === r.cat)?.icon ?? "";
}

function rowHtml(r: LibRow, cur: string): string {
  const on = picked.has(r.key);
  const sub =
    r.kind === "source" ? `${r.uri ?? tr("lib.noPath")} · ${tr("lib.size.uses", { n: r.uses })}` : r.kind === "chat" && r.sub !== "local" ? r.sub : "";
  const acts =
    r.kind === "source"
      ? `<button type="button" class="tm-b" data-act="file" title="${tr("lib.openFile")}"${r.uri ? "" : " disabled"}>📂</button><button type="button" class="tm-b" data-act="open" title="${tr("lib.gotoNode")}"${r.nodeId ? "" : " disabled"}>⌖</button>`
      : `<button type="button" class="tm-b" data-act="open" title="${tr(r.kind === "chat" ? "lib.readChat" : "lib.gotoNode")}">${r.kind === "chat" ? "📖" : "⌖"}</button>`;
  return (
    `<div class="tmg-row lib-row${on ? " sel" : ""}" data-key="${esc(r.key)}">` +
    `<span class="tmg-chk"><input type="checkbox"${on ? " checked" : ""} title="${tr("ov.pick")}"></span>` +
    `<span class="lib-t"><b><i>${iconOf(r)}</i>${r.label ? `<code>${r.label}</code>` : ""}${esc(r.title || tr("lib.untitled"))}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span>` +
    `<span class="lib-tab${r.tabId === cur ? " cur" : ""}">${esc(r.tabName)}</span>` +
    `<span class="tmg-n${r.disk === "missing" ? " lib-warn" : ""}">${sizeText(r)}</span>` +
    `<span class="tmg-d">${day(r.created)}</span><span class="tmg-d">${r.kind === "source" ? "—" : stamp(r.edited)}</span>` +
    `<span class="tmg-acts">${acts}</span></div>`
  );
}

const COLS: [LibSort, Key, string][] = [
  ["tab", "lib.c.tab", "lib-tab"],
  ["size", "lib.c.size", "tmg-n"],
  ["created", "tmg.c.created", "tmg-d"],
  ["edited", "tmg.c.edited", "tmg-d"],
];

function arrow(k: LibSort): string {
  if (k !== sortKey) return "";
  const asc = (k === "name" || k === "tab") === (sortDir === 1);
  return asc ? " ↑" : " ↓";
}

function render() {
  renderNav();
  const page = isPage(view);
  $("libTools").hidden = page;
  $("libBulk").hidden = page;
  $("libPage").hidden = !page;
  $("libList").hidden = page;
  $("libCount").textContent = tr("lib.count", { n: rows.length.toLocaleString(locale()) });
  if (view === "transfer") return renderTransfer();
  if (view === "usage") return renderUsage();
  // 有找不到的檔案時，全部與附件分類可以只看它們
  const missing = rows.filter((r) => r.disk === "missing").length;
  if (!missing) missingOnly = false;
  $("libMissWrap").hidden = !missing || (view !== "all" && view !== "source");
  $<HTMLInputElement>("libMiss").checked = missingOnly;
  $("libMissText").textContent = tr("lib.missOnly", { n: missing });
  const list = visible();
  const cur = activeTab()?.id ?? "";
  const head =
    `<div class="tmg-row lib-row tmg-head"><span class="tmg-chk"><input id="libAll" type="checkbox" title="${tr("ov.all")}"></span>` +
    `<button type="button" class="lib-t tmg-sort${sortKey === "name" ? " on" : ""}" data-sort="name">${tr("lib.c.name")}${arrow("name")}</button>` +
    COLS.map(([k, label, cls]) => `<button type="button" class="${cls} tmg-sort${sortKey === k ? " on" : ""}" data-sort="${k}">${tr(label)}${arrow(k)}</button>`).join("") +
    `<span class="tmg-acts"></span></div>`;
  $("libList").innerHTML = head + (list.length ? list.map((r) => rowHtml(r, cur)).join("") : `<div class="ov-empty">${tr(rows.length ? "lib.noMatch" : "lib.empty")}</div>`);
  renderPicked();
}

/** 只更新勾選相關的地方，不重畫清單（雙擊才點得到同一列） */
function renderPicked() {
  if (isPage(view)) return;
  const list = visible();
  const all = list.length > 0 && list.every((r) => picked.has(r.key));
  const box = document.getElementById("libAll") as HTMLInputElement | null;
  if (box) {
    box.checked = all;
    box.indeterminate = !all && list.some((r) => picked.has(r.key));
  }
  $("libPicked").textContent = picked.size ? tr("ov.picked", { n: picked.size }) : tr("lib.pickHint");
  const del = pickedRows().filter((r) => r.kind !== "source").length;
  document.querySelectorAll<HTMLButtonElement>("#libBulk [data-bulk]").forEach((b) => (b.disabled = busy || !picked.size || (b.dataset.bulk === "del" && !del)));
}

function renderTransfer() {
  const nodes = new Map<string, number>();
  for (const r of rows) if (r.kind === "node") nodes.set(r.tabId, (nodes.get(r.tabId) ?? 0) + 1);
  const all = visTabs.length > 0 && visTabs.every((t) => xfPicked.has(t.id));
  $("libPage").innerHTML =
    `<div class="lib-xf"><h3>${tr("lib.xf.export")}</h3><p>${tr("lib.xf.export.tip")}</p><button type="button" class="ov-tbtn" data-xf="export">⇧ ${tr("act.export")}</button></div>` +
    `<div class="lib-xf"><h3>${tr("lib.xf.tabs")}</h3><p>${tr("lib.xf.tabs.tip")}</p>` +
    `<div class="lib-xtabs"><label class="lib-xall"><input type="checkbox" data-xt=""${all ? " checked" : ""}>${tr("ov.all")}</label>` +
    visTabs.map((t) => `<label><input type="checkbox" data-xt="${esc(t.id)}"${xfPicked.has(t.id) ? " checked" : ""}><b>${esc(t.name)}</b><small>${tr("lib.xf.nodes", { n: nodes.get(t.id) ?? 0 })}</small></label>`).join("") +
    `</div><button type="button" class="ov-tbtn" data-xf="exportTabs"${xfPicked.size ? "" : " disabled"}>⇧ ${tr("lib.xf.tabs.btn", { n: xfPicked.size })}</button></div>` +
    `<div class="lib-xf"><h3>${tr("lib.xf.import")}</h3><p>${tr("lib.xf.import.tip")}</p><button type="button" class="ov-tbtn" data-xf="import">⇩ ${tr("act.import")}</button></div>`;
}

/** 佔用空間：知識庫資料夾（資料庫、自動備份、複製進來的檔案）與附件的外部檔案 */
function renderUsage() {
  const files = rows.filter((r) => r.disk === "file");
  const ext = files.reduce((a, r) => a + r.size, 0);
  const missing = rows.filter((r) => r.disk === "missing").length;
  const line = (label: string, bytes: number, note = "", cls = "") => `<span class="${cls}">${label}</span><b class="${cls}">${formatBytes(bytes)}</b><small class="${cls}">${note}</small>`;
  const u = usage;
  $("libPage").innerHTML =
    `<div class="lib-xf"><h3>${tr("lib.use.vault")}</h3><p>${tr("lib.use.vault.tip")}</p>` +
    (u
      ? `<div class="lib-use">${line(tr("lib.use.db"), u.db, tr("lib.use.db.tip"))}${line(tr("lib.use.backups"), u.backups, tr("lib.use.backups.tip", { n: u.backup_count }))}${line(tr("lib.use.files"), u.files)}${u.other ? line(tr("lib.use.other"), u.other) : ""}${line(tr("lib.use.total"), u.db + u.backups + u.files + u.other, "", "tot")}</div><p><code>${esc(u.dir)}</code></p>`
      : `<p>${tr("cv.loading")}</p>`) +
    `<button type="button" class="ov-tbtn" data-xf="dir">📁 ${tr("lib.use.openDir")}</button><button type="button" class="ov-tbtn" data-xf="tabs">▤ ${tr("lib.use.byTab")}</button></div>` +
    `<div class="lib-xf"><h3>${tr("lib.use.ext")}</h3><p>${tr("lib.use.ext.tip")}</p>` +
    `<div class="lib-use">${line(tr("lib.use.extFiles", { n: files.length }), ext)}</div>` +
    (missing ? `<p class="lib-warn">${tr("lib.use.missing", { n: missing })}</p><button type="button" class="ov-tbtn" data-xf="missing">${tr("lib.use.showMissing")}</button>` : `<p>${tr("lib.use.noMissing")}</p>`) +
    `</div>`;
  if (!u)
    void api
      .libraryUsage()
      .then((x) => {
        usage = x;
        if (view === "usage" && libraryOpen()) renderUsage();
      })
      .catch((e: Error) => toast(e.message));
}

const pickedRows = () => rows.filter((r) => picked.has(r.key));

/** 整批刪除節點與對話（附件不在這裡刪：要到節點裡移除） */
async function removePicked() {
  const list = pickedRows().filter((r) => r.kind !== "source");
  if (!list.length || busy) return;
  const nodes = list.filter((r) => r.kind === "node");
  const chats = list.filter((r) => r.kind === "chat");
  const skipped = picked.size - list.length;
  const names = list
    .slice(0, 6)
    .map((r) => (lang() === "en" ? `“${r.title}”` : `「${r.title}」`))
    .join(lang() === "en" ? ", " : "、");
  const ok = await ask({
    title: tr("lib.del.title", { n: list.length }),
    msg: tr("lib.del.msg", { nodes: nodes.length, chats: chats.length, names: names + (list.length > 6 ? tr("tmg.andMore", { n: list.length - 6 }) : "") }) + (skipped ? "\n" + tr("lib.del.skipSrc", { n: skipped }) : ""),
    ok: tr("tab.del"),
    danger: true,
  });
  if (!ok) return;
  busy = true;
  renderPicked();
  const tabs = new Set<string>();
  let done = 0;
  let err = "";
  try {
    await hooks.before();
    for (const r of list) {
      try {
        await (r.kind === "node" ? api.nodes.remove(r.id) : api.chats.remove(r.id));
        tabs.add(r.tabId);
        picked.delete(r.key);
        done++;
      } catch (e) {
        err ||= (e as Error).message;
      }
    }
    if (tabs.size) await hooks.changed([...tabs]);
  } finally {
    busy = false;
  }
  toast(err ? tr("lib.del.fail", { n: done, err }) : tr("lib.del.done", { n: done }));
  await reload();
}

async function openRow(r: LibRow) {
  if (r.kind === "chat") return hooks.openChat(r.id);
  if (!r.nodeId) return;
  closeLibrary();
  await hooks.gotoNode(r.tabId, r.nodeId).catch((e: Error) => toast(e.message));
}

export function initLibrary(h: LibraryHooks): void {
  hooks = h;
  onTabsChanged(() => void reload());
  onLangChange(() => libraryOpen() && render());
  $("libClose").addEventListener("click", closeLibrary);
  $("libFilter").addEventListener("input", (e) => {
    query = (e.target as HTMLInputElement).value;
    render();
  });
  $("libTab").addEventListener("change", (e) => {
    tabFilter = (e.target as HTMLSelectElement).value;
    render();
  });
  $("libNav").addEventListener("click", (e) => {
    const b = (e.target as Element).closest<HTMLElement>("[data-cat], [data-link]");
    if (!b) return;
    if (b.dataset.cat) return setView(b.dataset.cat as CatId);
    LINKS.find((l) => l.id === b.dataset.link)?.run();
  });
  // 匯入匯出頁：勾選要匯出的分頁（空的 data-xt 是全選）
  $("libPage").addEventListener("change", (e) => {
    const box = (e.target as Element).closest<HTMLInputElement>("input[data-xt]");
    if (!box) return;
    const id = box.dataset.xt!;
    if (!id) for (const t of visTabs) box.checked ? xfPicked.add(t.id) : xfPicked.delete(t.id);
    else box.checked ? xfPicked.add(id) : xfPicked.delete(id);
    renderTransfer();
  });
  $("libMiss").addEventListener("change", (e) => {
    missingOnly = (e.target as HTMLInputElement).checked;
    render();
  });
  $("libPage").addEventListener("click", (e) => {
    const x = (e.target as Element).closest<HTMLElement>("[data-xf]")?.dataset.xf;
    if (x === "dir") void api.dataDir.open().catch((err: Error) => toast(err.message));
    else if (x === "missing") {
      setView("source");
      missingOnly = true;
      render();
    } else if (x === "tabs") hooks.tabManager();
    else if (x === "export") hooks.exportTabs(null);
    else if (x === "exportTabs" && xfPicked.size) hooks.exportTabs(visTabs.filter((t) => xfPicked.has(t.id)).map((t) => t.id));
    else if (x === "import") {
      closeLibrary();
      hooks.importJson();
    }
  });
  $("libBulk").addEventListener("click", (e) => {
    const b = (e.target as Element).closest<HTMLElement>("[data-bulk]")?.dataset.bulk;
    if (b === "none") {
      picked.clear();
      render();
    } else if (b === "del") void removePicked();
  });
  $("libList").addEventListener("click", (e) => {
    const el = e.target as HTMLElement;
    const sort = el.closest<HTMLElement>("[data-sort]")?.dataset.sort as LibSort | undefined;
    if (sort) {
      if (sort === sortKey) sortDir = sortDir === 1 ? -1 : 1;
      else [sortKey, sortDir] = [sort, 1];
      return render();
    }
    if (el.id === "libAll") {
      const on = (el as HTMLInputElement).checked;
      for (const r of visible()) on ? picked.add(r.key) : picked.delete(r.key);
      return render();
    }
    const row = el.closest<HTMLElement>(".lib-row[data-key]");
    const r = rows.find((x) => x.key === row?.dataset.key);
    if (!row || !r) return;
    const act = el.closest<HTMLElement>("[data-act]")?.dataset.act;
    if (act === "open") return void openRow(r);
    if (act === "file") return void api.sources.open(r.id).catch((err: Error) => toast(err.message));
    // 點在其他地方：切換勾選（只改這一列）
    picked.has(r.key) ? picked.delete(r.key) : picked.add(r.key);
    row.classList.toggle("sel", picked.has(r.key));
    const box = row.querySelector<HTMLInputElement>(".tmg-chk input");
    if (box) box.checked = picked.has(r.key);
    renderPicked();
  });
  // 雙擊一列：開啟（節點、附件跳到節點，對話打開原始對話）；前兩下單擊各切換一次勾選，剛好回到原狀
  $("libList").addEventListener("dblclick", (e) => {
    const el = e.target as HTMLElement;
    const r = rows.find((x) => x.key === el.closest<HTMLElement>(".lib-row[data-key]")?.dataset.key);
    if (!r || el.closest("[data-act], .tmg-chk")) return;
    void openRow(r);
  });
  // 對話框裡打字時不觸發畫布快捷鍵
  $("libDlg").addEventListener("keydown", (e) => {
    if (e.key !== "Escape") e.stopPropagation();
  });
  $("libDlg").addEventListener("pointerdown", (e) => {
    if (e.target === $("libDlg")) closeLibrary();
  });
}

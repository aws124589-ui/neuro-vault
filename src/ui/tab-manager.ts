/**
 * 分頁管理視窗：蓋在畫面上的整頁清單，列出每個分頁的節點數、連結數、字數、大小、對話數、建立與最後修改日期。
 * 可以篩選、依欄位排序、雙擊開啟、改名，也可以勾選多個分頁一起複製、移到最前面、授權 AI、取消授權、刪除。
 * 鎖定中的分頁不顯示統計（不透露內容多寡）。
 */
import * as api from "../data/api";
import { lockStatus, protectTabs, unprotectTabs } from "../app/lock-flow";
import { isAuthorized, setAuthorized } from "../auto/authorize";
import { type Key, lang, onLangChange, t as tr } from "../i18n";
import { ask } from "./dialog";
import { $ } from "./dom";
import { type TabRow, type TabSort, buildRows, filterTabRows, formatBytes, sortTabRows, totals } from "./tab-rows";
import { activeTab, allTabs, deleteTabs, duplicateTab, moveToFront, onTabsChanged, refreshTabs, switchTo } from "./tabs";
import { toast } from "./toast";
import { openTabMerge } from "./tab-merge";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** 欄位：排序鍵、標題、數字欄 */
const COLS: [TabSort, Key][] = [
  ["nodes", "tmg.c.nodes"],
  ["links", "tmg.c.links"],
  ["chars", "tmg.c.chars"],
  ["bytes", "tmg.c.bytes"],
  ["created", "tmg.c.created"],
  ["edited", "tmg.c.edited"],
];

let rows: TabRow[] = [];
let query = "";
let sortKey: TabSort = "pos";
let sortDir: 1 | -1 = 1;
const picked = new Set<string>();
let busy = false;

export const tabManagerOpen = () => $("tmgDlg").classList.contains("show");

export function openTabManager(): void {
  picked.clear();
  query = "";
  $<HTMLInputElement>("tmgFilter").value = "";
  $("tmgDlg").classList.add("show");
  void reload();
}

export function closeTabManager(): void {
  $("tmgDlg").classList.remove("show");
}

/** 重新讀取分頁與統計 */
async function reload() {
  if (!tabManagerOpen()) return;
  const unlocked = new Set(lockStatus().unlocked);
  const tabs = allTabs();
  const stats = await api.tabs.stats().catch(() => []);
  rows = buildRows(tabs, stats, new Set(tabs.filter((t) => t.locked && !unlocked.has(t.id)).map((t) => t.id)));
  const alive = new Set(rows.map((r) => r.id));
  for (const id of picked) if (!alive.has(id)) picked.delete(id);
  render();
}

const visible = () => sortTabRows(filterTabRows(rows, query), sortKey, sortDir);

const locale = () => (lang() === "en" ? "en-US" : "zh-TW");
const day = (ms: number) => new Date(ms).toLocaleDateString(locale(), { year: "numeric", month: "2-digit", day: "2-digit" });
const stamp = (ms: number) => new Date(ms).toLocaleString(locale(), { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

function rowHtml(r: TabRow, cur: string): string {
  const s = r.stats;
  const n = (v: number | undefined) => (s ? (v ?? 0).toLocaleString(locale()) : "—");
  const icons =
    (r.protected ? `<span title="${tr(r.locked ? "tmg.locked" : "tmg.unlocked")}">${r.locked ? "🔒" : "🔓"}</span>` : "") +
    (isAuthorized(r.id) ? `<span title="${tr("tab.authed")}">🤖</span>` : "");
  return (
    `<div class="tmg-row${picked.has(r.id) ? " sel" : ""}${r.id === cur ? " cur" : ""}" data-id="${esc(r.id)}">` +
    `<span class="tmg-chk"><input type="checkbox"${picked.has(r.id) ? " checked" : ""} title="${tr("ov.pick")}"></span>` +
    `<span class="tmg-name" title="${tr("tmg.open.title")}"><span class="tmg-open">${esc(r.name)}</span>` +
    `${icons}${r.id === cur ? `<em>${tr("tmg.current")}</em>` : ""}</span>` +
    `<span class="tmg-n">${n(s?.nodes)}</span><span class="tmg-n">${n(s?.links)}</span><span class="tmg-n">${n(s?.chars)}</span>` +
    `<span class="tmg-n">${s ? formatBytes(s.bytes) : "—"}</span>` +
    `<span class="tmg-d">${day(r.created)}</span><span class="tmg-d">${s ? stamp(s.edited_at) : "—"}</span>` +
    `<span class="tmg-acts"><button type="button" class="tm-b" data-act="open" title="${tr("tmg.open.btn")}">↗</button><button type="button" class="tm-b" data-act="ren" title="${tr("tab.rename")}">✎</button></span></div>`
  );
}

function render() {
  const list = visible();
  const cur = activeTab()?.id ?? "";
  const head =
    `<div class="tmg-row tmg-head"><span class="tmg-chk"><input id="tmgAll" type="checkbox" title="${tr("ov.all")}"></span>` +
    `<button type="button" class="tmg-name tmg-sort${sortKey === "name" ? " on" : ""}" data-sort="name">${tr("tmg.c.name")}${arrow("name")}</button>` +
    COLS.map(([k, label]) => `<button type="button" class="${k === "created" || k === "edited" ? "tmg-d" : "tmg-n"} tmg-sort${sortKey === k ? " on" : ""}" data-sort="${k}">${tr(label)}${arrow(k)}</button>`).join("") +
    `<button type="button" class="tmg-acts tmg-sort${sortKey === "pos" ? " on" : ""}" data-sort="pos" title="${tr("tmg.c.pos.title")}">${tr("tmg.c.pos")}</button></div>`;
  $("tmgList").innerHTML = head + (list.length ? list.map((r) => rowHtml(r, cur)).join("") : `<div class="ov-empty">${tr("tmg.empty")}</div>`);
  renderPicked();
}

/** 只更新勾選相關的地方（全選框、已選幾個、批量按鈕），不重畫清單（雙擊才點得到同一列） */
function renderPicked() {
  const list = visible();
  const all = list.length > 0 && list.every((r) => picked.has(r.id));
  const allBox = $<HTMLInputElement>("tmgAll");
  allBox.checked = all;
  allBox.indeterminate = !all && list.some((r) => picked.has(r.id));
  const sum = totals(rows);
  $("tmgCount").textContent = tr("tmg.count", { n: rows.length, nodes: sum.nodes.toLocaleString(locale()), links: sum.links.toLocaleString(locale()), size: formatBytes(sum.bytes) });
  $("tmgPicked").textContent = picked.size ? tr("ov.picked", { n: picked.size }) : tr("tmg.pickHint");
  // 合併要兩個以上；受保護的分頁不能合併（內容是密文）
  const merge = pickedIds().filter((id) => !rows.find((r) => r.id === id)?.protected).length === picked.size && picked.size >= 2;
  document.querySelectorAll<HTMLButtonElement>("#tmgBulk [data-bulk]").forEach((b) => (b.disabled = !picked.size || busy || (b.dataset.bulk === "merge" && !merge)));
}

/** 排序箭頭：數量與日期預設由大到小 */
function arrow(k: TabSort): string {
  if (k !== sortKey) return "";
  const asc = (k === "pos" || k === "name") === (sortDir === 1);
  return asc ? " ↑" : " ↓";
}

/** 勾選的分頁，照目前的順序 */
const pickedIds = () => allTabs().filter((t) => picked.has(t.id)).map((t) => t.id);

async function bulk(what: string) {
  const ids = pickedIds();
  if (!ids.length || busy) return;
  const names = (list: string[]) =>
    list
      .slice(0, 6)
      .map((id) => (lang() === "en" ? `“${rows.find((r) => r.id === id)?.name ?? ""}”` : `「${rows.find((r) => r.id === id)?.name ?? ""}」`))
      .join(lang() === "en" ? ", " : "、") + (list.length > 6 ? tr("tmg.andMore", { n: list.length - 6 }) : "");
  busy = true;
  render();
  try {
    if (what === "merge") return openTabMerge(ids.map((id) => ({ id, name: rows.find((r) => r.id === id)?.name ?? "" })));
    if (what === "none") picked.clear();
    else if (what === "dup") {
      let made = 0;
      let skipped = 0;
      for (const id of ids)
        if (allTabs().find((t) => t.id === id)?.locked) skipped++;
        else {
          await duplicateTab(id, true);
          made++;
        }
      toast(skipped ? tr("tmg.dup.skip", { n: made, s: skipped }) : tr("tmg.dup.done", { n: made }));
    } else if (what === "front") {
      await moveToFront(ids);
      toast(tr("tmg.front.done", { n: ids.length }));
    } else if (what === "auth" || what === "unauth") {
      const on = what === "auth";
      if (on && !(await ask({ title: tr("auto.authorize"), msg: tr("tmg.auth.msg", { n: ids.length, names: names(ids) }), ok: tr("auto.authorize.ok") }))) return;
      for (const id of ids) setAuthorized(id, on);
      toast(tr(on ? "tmg.auth.done" : "tmg.unauth.done", { n: ids.length }));
    } else if (what === "protect") {
      // 已經受保護的略過；密碼只問一次
      const todo = ids.filter((id) => !rows.find((r) => r.id === id)?.protected);
      const skip = ids.length - todo.length;
      if (!todo.length) return toast(tr("tmg.prot.none"));
      const n = await protectTabs(todo);
      if (n) toast(skip ? tr("tmg.prot.skip", { n, s: skip }) : tr("tmg.prot.done", { n }));
    } else if (what === "unprotect") {
      const todo = ids.filter((id) => rows.find((r) => r.id === id)?.protected);
      if (!todo.length) return toast(tr("tmg.unprot.none"));
      const n = await unprotectTabs(todo, names(todo));
      if (n) toast(tr("tmg.unprot.done", { n }));
    } else if (what === "del") {
      if (ids.length >= allTabs().length) return toast(tr("tmg.del.all"));
      const n = ids.reduce((a, id) => a + (rows.find((r) => r.id === id)?.stats?.nodes ?? 0), 0);
      const ok = await ask({ title: tr("tmg.del.title", { n: ids.length }), msg: tr("tmg.del.msg", { names: names(ids), nodes: n }), ok: tr("tab.del"), danger: true });
      if (!ok) return;
      const r = await deleteTabs(ids);
      for (const id of ids) picked.delete(id);
      toast(r.failed.length ? tr("tmg.del.fail", { n: r.deleted, err: r.failed[0] }) : tr("tmg.del.done", { n: r.deleted }));
    }
  } catch (e) {
    toast((e as Error).message);
  } finally {
    busy = false;
    await refreshTabs().catch(() => {});
  }
}

/** 關掉視窗並切換到這個分頁 */
function openTab(id: string) {
  closeTabManager();
  void switchTo(id).catch((err: Error) => toast(err.message));
}

/** 就地改名：Enter 或離開輸入框確定，Esc 取消 */
function rename(row: HTMLElement, id: string) {
  const btn = row.querySelector<HTMLElement>(".tmg-open");
  const r = rows.find((x) => x.id === id);
  if (!btn || !r) return;
  const inp = document.createElement("input");
  inp.className = "tinput";
  inp.value = r.name;
  inp.maxLength = 24;
  btn.replaceWith(inp);
  inp.focus();
  inp.select();
  let done = false;
  const finish = async (save: boolean) => {
    if (done) return;
    done = true;
    const v = inp.value.trim();
    try {
      if (save && v && v !== r.name) await api.tabs.rename(id, v);
    } catch (e) {
      toast((e as Error).message);
    }
    await refreshTabs();
  };
  inp.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") void finish(true);
    else if (e.key === "Escape") void finish(false);
  });
  inp.addEventListener("blur", () => void finish(true));
}

export function initTabManager(): void {
  onTabsChanged(() => void reload());
  onLangChange(() => tabManagerOpen() && render());
  $("tmgClose").addEventListener("click", closeTabManager);
  $("tmgFilter").addEventListener("input", (e) => {
    query = (e.target as HTMLInputElement).value;
    render();
  });
  $("tmgBulk").addEventListener("click", (e) => {
    const b = (e.target as Element).closest<HTMLElement>("[data-bulk]");
    if (b) void bulk(b.dataset.bulk!);
  });
  $("tmgList").addEventListener("click", (e) => {
    const el = e.target as HTMLElement;
    const sort = el.closest<HTMLElement>("[data-sort]")?.dataset.sort as TabSort | undefined;
    if (sort) {
      if (sort === sortKey) sortDir = sortDir === 1 ? -1 : 1;
      else [sortKey, sortDir] = [sort, 1];
      return render();
    }
    if (el.id === "tmgAll") {
      const on = (el as HTMLInputElement).checked;
      for (const r of visible()) on ? picked.add(r.id) : picked.delete(r.id);
      return render();
    }
    const row = el.closest<HTMLElement>(".tmg-row[data-id]");
    const id = row?.dataset.id;
    if (!row || !id || el.closest(".tinput")) return;
    const act = el.closest<HTMLElement>("[data-act]")?.dataset.act;
    if (act === "open") return openTab(id);
    if (act === "ren") return rename(row, id);
    // 點在其他地方：切換勾選（只改這一列）
    picked.has(id) ? picked.delete(id) : picked.add(id);
    row.classList.toggle("sel", picked.has(id));
    const box = row.querySelector<HTMLInputElement>(".tmg-chk input");
    if (box) box.checked = picked.has(id);
    renderPicked();
  });
  // 雙擊一列：開啟那個分頁（單擊是勾選）
  $("tmgList").addEventListener("dblclick", (e) => {
    const el = e.target as HTMLElement;
    const id = el.closest<HTMLElement>(".tmg-row[data-id]")?.dataset.id;
    if (!id || el.closest(".tinput, [data-act], .tmg-chk")) return;
    // 前兩下單擊各切換一次勾選，剛好回到原狀
    openTab(id);
  });
  // 對話框裡打字時不觸發畫布快捷鍵
  $("tmgDlg").addEventListener("keydown", (e) => {
    if (e.key !== "Escape") e.stopPropagation();
  });
  $("tmgDlg").addEventListener("pointerdown", (e) => {
    if (e.target === $("tmgDlg")) closeTabManager();
  });
}

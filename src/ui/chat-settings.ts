/**
 * 設定頁的「對話紀錄」分類：是否保存對話，以及對話紀錄管理（直接放在設定頁裡，不另開視窗；版面與操作同「分頁管理」）：
 * 一張清單列出所有分頁的對話（標題、分頁、則數、最後更新），可以篩選、依欄位排序；
 * 點一列勾選、雙擊或 ↗ 開啟（切到那個分頁並打開對話頁）、📖 閱讀原始對話（唯讀）、✎ 就地改名；
 * 勾選後整批建立對話節點（§2.7，已經有的略過）或刪除。
 * 對話屬於分頁（規格 §2.8）：鎖定中的分頁要先解鎖才會列出它的對話。問答不保存。
 */
import * as api from "../data/api";
import type { ChatSummary } from "../data/types";
import { sourceName } from "../io/chat-import";
import { type Key, lang, t } from "../i18n";
import { settings } from "../state/settings";
import { chatDeleted } from "./chat-panel";
import { ask } from "./dialog";
import { registerSection } from "./settings-page";
import { toast } from "./toast";

export interface ChatSettingsHooks {
  /** 切到分頁並打開這段對話 */
  open(tabId: string, chatId: string): Promise<void>;
  /** 打開原始對話（唯讀） */
  read(chatId: string): void;
  /** 在分頁裡替這些對話建立對話節點（已經有的略過）；回傳建立了幾個 */
  makeNodes(tabId: string, chatIds: string[]): Promise<number>;
}

type Sort = "title" | "tab" | "count" | "updated";
interface Row extends ChatSummary {
  tabName: string;
  /** 從其他 AI 搬來的：來源名稱；在本程式聊的是空字串 */
  src: string;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const locale = () => (lang() === "en" ? "en-US" : "zh-TW");
const stamp = (ms: number) => new Date(ms).toLocaleString(locale(), { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
const srcName = (o: string) => (o === "local" ? "" : sourceName(o) ?? (o === "paste" ? t("cim.paste") : o));

const body = document.createElement("div");
body.className = "cm-set";

let hooks: ChatSettingsHooks;
let rows: Row[] = [];
let tabCount = 0;
let lockedTabs = 0;
let loadErr = "";
let query = "";
let sortKey: Sort = "updated";
let sortDir: 1 | -1 = -1;
const picked = new Set<string>();
let busy = false;

async function load() {
  try {
    const [tabs, lock] = await Promise.all([api.tabs.list(), api.lock.status()]);
    const unlocked = new Set(lock.unlocked);
    const open = tabs.filter((tab) => !(tab.locked && !unlocked.has(tab.id)));
    tabCount = tabs.length;
    lockedTabs = tabs.length - open.length;
    const lists = await Promise.all(open.map((tab) => api.chats.list(tab.id)));
    rows = open.flatMap((tab, i) => lists[i].map((c) => ({ ...c, tabName: tab.name, src: srcName(c.origin) })));
    loadErr = "";
  } catch (e) {
    rows = [];
    loadErr = (e as Error).message;
  }
  const alive = new Set(rows.map((r) => r.id));
  for (const id of [...picked]) if (!alive.has(id)) picked.delete(id);
}

/** 篩選：標題、分頁名稱、來源 */
function visible(): Row[] {
  const q = query.trim().toLowerCase();
  const list = q ? rows.filter((r) => [r.title, r.tabName, r.src].some((s) => s.toLowerCase().includes(q))) : rows;
  const cmp: Record<Sort, (a: Row, b: Row) => number> = {
    title: (a, b) => a.title.localeCompare(b.title, locale()),
    tab: (a, b) => a.tabName.localeCompare(b.tabName, locale()) || b.updated_at - a.updated_at,
    count: (a, b) => a.count - b.count,
    updated: (a, b) => a.updated_at - b.updated_at,
  };
  return [...list].sort((a, b) => cmp[sortKey](a, b) * sortDir);
}

/** 排序箭頭 */
const arrow = (k: Sort) => (k !== sortKey ? "" : sortDir === 1 ? " ↑" : " ↓");

const COLS: [Sort, Key, string][] = [
  ["tab", "cm.c.tab", "cm-tab"],
  ["count", "cm.c.count", "tmg-n"],
  ["updated", "cm.c.updated", "tmg-d"],
];

async function render() {
  await load();
  const s = settings.get();
  body.innerHTML =
    `<label class="sm-row"><span><b>${t("set.chats.save")}</b><small>${t("set.chats.save.desc")}</small></span>` +
    `<input type="checkbox" data-save${s.saveChats ? " checked" : ""}><i class="sw"></i></label>` +
    `<h3 class="th-h">${t("cm.title")}<span id="cmCount" class="ov-count"></span></h3>` +
    (loadErr
      ? `<p class="st-desc">${esc(loadErr)}</p>`
      : `<div class="ov-tools cm-tools"><input id="cmFilter" type="text" autocomplete="off" spellcheck="false" placeholder="${t("cm.filter.ph")}" value="${esc(query)}"></div>` +
        `<div class="ov-bulk cm-bulk"><span id="cmPicked"></span><span class="sp"></span>` +
        `<button type="button" data-bulk="nodes" title="${t("cm.b.nodes.title")}">${t("cm.b.nodes")}</button><button type="button" data-bulk="del" class="danger">${t("cm.b.del")}</button><button type="button" data-bulk="none">${t("ov.clearPick")}</button></div>` +
        '<div id="cmList"></div>') +
    (lockedTabs ? `<p class="st-desc">🔒 ${t("cm.locked", { n: lockedTabs })}</p>` : "");
  renderList();
}

function rowHtml(r: Row): string {
  const on = picked.has(r.id);
  return (
    `<div class="tmg-row cm-row${on ? " sel" : ""}" data-id="${r.id}" data-tab="${r.tab_id}">` +
    `<span class="tmg-chk"><input type="checkbox"${on ? " checked" : ""} title="${t("ov.pick")}"></span>` +
    `<span class="tmg-name" title="${t("cm.open.title")}">${r.src ? `<i class="ch-h-src">${esc(r.src)}</i>` : ""}<span class="tmg-open">${esc(r.title || t("chat.hist.untitled"))}</span></span>` +
    `<span class="cm-tab" title="${esc(r.tabName)}">${esc(r.tabName)}</span>` +
    `<span class="tmg-n">${r.count.toLocaleString(locale())}</span><span class="tmg-d">${stamp(r.updated_at)}</span>` +
    `<span class="tmg-acts"><button type="button" class="tm-b" data-act="read" title="${t("cm.read.btn")}">📖</button><button type="button" class="tm-b" data-act="open" title="${t("cm.open.btn")}">↗</button><button type="button" class="tm-b" data-act="ren" title="${t("chat.hist.rename")}">✎</button></span></div>`
  );
}

function renderList() {
  const box = body.querySelector<HTMLElement>("#cmList");
  if (!box) return;
  const list = visible();
  const head =
    `<div class="tmg-row cm-row tmg-head"><span class="tmg-chk"><input id="cmAll" type="checkbox" title="${t("ov.all")}"></span>` +
    `<button type="button" class="tmg-name tmg-sort${sortKey === "title" ? " on" : ""}" data-sort="title">${t("cm.c.title")}${arrow("title")}</button>` +
    COLS.map(([k, label, cls]) => `<button type="button" class="${cls} tmg-sort${sortKey === k ? " on" : ""}" data-sort="${k}">${t(label)}${arrow(k)}</button>`).join("") +
    "<span></span></div>";
  box.innerHTML = rows.length ? head + (list.length ? list.map(rowHtml).join("") : `<div class="ov-empty">${t("cm.none")}</div>`) : `<div class="ov-empty">${t("chat.hist.empty")}</div>`;
  renderPicked();
}

/** 只更新勾選相關的地方（全選框、已選幾段、批量按鈕），不重畫清單（雙擊才點得到同一列） */
function renderPicked() {
  const list = visible();
  const all = list.length > 0 && list.every((r) => picked.has(r.id));
  const allBox = body.querySelector<HTMLInputElement>("#cmAll");
  if (allBox) {
    allBox.checked = all;
    allBox.indeterminate = !all && list.some((r) => picked.has(r.id));
  }
  const count = body.querySelector("#cmCount");
  if (count) count.textContent = t("cm.count", { n: rows.length, tabs: tabCount - lockedTabs });
  const p = body.querySelector("#cmPicked");
  if (p) p.textContent = picked.size ? t("cm.picked", { n: picked.size }) : t("cm.pickHint");
  body.querySelectorAll<HTMLButtonElement>("[data-bulk]").forEach((b) => (b.disabled = !picked.size || busy));
}

async function bulk(what: string) {
  if (what === "none") {
    picked.clear();
    return renderList();
  }
  const ids = rows.filter((r) => picked.has(r.id)).map((r) => r.id);
  if (!ids.length || busy) return;
  if (what === "nodes") return makeNodes(ids);
  const one = ids.length === 1 ? rows.find((r) => r.id === ids[0]) : null;
  const msg = one ? t("chat.hist.delete.msg", { name: one.title || t("chat.hist.untitled") }) : t("cm.delSel.msg", { n: ids.length });
  if (!(await ask({ title: t("chat.hist.delete"), msg, ok: t("chat.hist.delete.ok"), danger: true }))) return;
  busy = true;
  renderPicked();
  let done = 0;
  try {
    for (const id of ids) {
      await api.chats.remove(id);
      chatDeleted(id);
      picked.delete(id);
      done++;
    }
    toast(t("cm.del.done", { n: done }));
  } catch (e) {
    toast((e as Error).message);
  } finally {
    busy = false;
    void render();
  }
}

/** 替勾選的對話建立對話節點：依所在的分頁分別建立，已經有的略過 */
async function makeNodes(ids: string[]) {
  const byTab = new Map<string, string[]>();
  for (const r of rows) if (ids.includes(r.id)) byTab.set(r.tab_id, [...(byTab.get(r.tab_id) ?? []), r.id]);
  busy = true;
  renderPicked();
  let made = 0;
  try {
    for (const [tab, list] of byTab) made += await hooks.makeNodes(tab, list);
    toast(made ? t("cm.nodes.done", { n: made, tabs: byTab.size, skip: ids.length - made }) : t("cm.nodes.none"));
  } catch (e) {
    toast((e as Error).message);
  } finally {
    busy = false;
    renderPicked();
  }
}

/** 就地改名：Enter 或離開輸入框確定，Esc 取消 */
function rename(row: HTMLElement, id: string) {
  const name = row.querySelector<HTMLElement>(".tmg-open");
  const r = rows.find((x) => x.id === id);
  if (!name || !r) return;
  const inp = document.createElement("input");
  inp.className = "tinput";
  inp.value = r.title;
  inp.maxLength = 60;
  name.replaceWith(inp);
  inp.focus();
  inp.select();
  let done = false;
  const finish = async (save: boolean) => {
    if (done) return;
    done = true;
    const v = inp.value.trim();
    if (save && v && v !== r.title) await api.chats.rename(id, v).catch((e: Error) => toast(e.message));
    void render();
  };
  inp.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") void finish(true);
    else if (e.key === "Escape") void finish(false);
  });
  inp.addEventListener("blur", () => void finish(true));
}

export function initChatSettings(h: ChatSettingsHooks): void {
  hooks = h;
  body.addEventListener("input", (e) => {
    const el = e.target as HTMLInputElement;
    if (el.id === "cmFilter") {
      query = el.value;
      renderList();
    }
  });
  // 打字時不觸發畫布快捷鍵（Esc 留給設定頁關閉）
  body.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") e.stopPropagation();
  });
  body.addEventListener("change", (e) => {
    const el = e.target as HTMLInputElement;
    if ("save" in el.dataset) settings.set({ saveChats: el.checked });
  });
  body.addEventListener("click", (e) => {
    const el = e.target as HTMLElement;
    const b = el.closest<HTMLElement>("[data-bulk]");
    if (b) return void bulk(b.dataset.bulk!);
    if (!el.closest("#cmList")) return;
    const sort = el.closest<HTMLElement>("[data-sort]")?.dataset.sort as Sort | undefined;
    if (sort) {
      if (sort === sortKey) sortDir = sortDir === 1 ? -1 : 1;
      else [sortKey, sortDir] = [sort, sort === "count" || sort === "updated" ? -1 : 1];
      return renderList();
    }
    if (el.id === "cmAll") {
      const on = (el as HTMLInputElement).checked;
      for (const r of visible()) on ? picked.add(r.id) : picked.delete(r.id);
      return renderList();
    }
    const row = el.closest<HTMLElement>(".cm-row[data-id]");
    const id = row?.dataset.id;
    if (!row || !id || el.closest(".tinput")) return;
    const act = el.closest<HTMLElement>("[data-act]")?.dataset.act;
    if (act === "open") return void hooks.open(row.dataset.tab!, id);
    if (act === "read") return hooks.read(id);
    if (act === "ren") return rename(row, id);
    // 點在其他地方：切換勾選（只改這一列）
    picked.has(id) ? picked.delete(id) : picked.add(id);
    row.classList.toggle("sel", picked.has(id));
    const box = row.querySelector<HTMLInputElement>(".tmg-chk input");
    if (box) box.checked = picked.has(id);
    renderPicked();
  });
  // 雙擊一列：開啟這段對話（單擊是勾選；前兩下單擊各切換一次，剛好回到原狀）
  body.addEventListener("dblclick", (e) => {
    const el = e.target as HTMLElement;
    const row = el.closest<HTMLElement>(".cm-row[data-id]");
    if (!row || el.closest(".tinput, [data-act], .tmg-chk")) return;
    void hooks.open(row.dataset.tab!, row.dataset.id!);
  });
  registerSection({ id: "chats", order: 60, icon: "🗨", label: "set.sec.chats", desc: "set.sec.chats.desc", body, onShow: render });
}

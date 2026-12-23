/**
 * 分頁列與「⋯」分頁管理選單：切換、新增、改名、刪除、排序、複製成新分頁。
 * 分頁按右鍵：改名、複製、AI 自動處理、授權 AI 自動操作、鎖定、刪除。
 * 分頁管理視窗（ui/tab-manager.ts）的批量操作也在這裡（deleteTabs、moveToFront）。
 * 上方最多顯示 MAX_VISIBLE 個，其餘收在選單裡（目前分頁一定會顯示）。
 */
import * as api from "../data/api";
import type { Tab } from "../data/types";
import { ask } from "./dialog";
import { $ } from "./dom";
import { toast } from "./toast";
import { sfx } from "./sound";
import { lockStatus, protectNewTab, protectTab, refreshLockStatus, relockTab, unlockTab, withPasswordAlways } from "../app/lock-flow";
import { openPopMenu } from "./pop-menu";
import { onLangChange, t as tr } from "../i18n";
import { isAuthorized, setAuthorized } from "../auto/authorize";
import { settings } from "../state/settings";

export const MAX_VISIBLE = 5;
const NAME_MAX = 24;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export interface TabHooks {
  /** [+] 選單：從文件建立（文件分析）、匯入 JSON */
  fromDoc(): void;
  /** [+] 選單：對話搬家 */
  fromChats(): void;
  importJson(): void;
  /** 離開目前分頁前（先把資料存完） */
  before(): Promise<void>;
  /** 目前分頁改變後（載入完成才 resolve） */
  change(tab: Tab): Promise<void> | void;
  /** 分頁被刪除後（清掉它的復原紀錄） */
  deleted(id: string): void;
  /** 打開分頁管理視窗 */
  manager(): void;
  /** 打開檔案管理器 */
  library(): void;
}

let list: Tab[] = [];
let counts = new Map<string, number>();
let activeId = "";
let hooks: TabHooks = { fromDoc: () => {}, fromChats: () => {}, importJson: () => {}, before: async () => {}, change: () => {}, deleted: () => {}, manager: () => {}, library: () => {} };
const changeListeners = new Set<() => void>();

/** 分頁清單重新讀取後通知（分頁管理視窗用） */
export function onTabsChanged(fn: () => void): void {
  changeListeners.add(fn);
}
let renaming = false;

/** 分頁的鎖定狀態：none 沒有保護、locked 鎖定中、open 解鎖中 */
function lockState(t: Tab): "none" | "locked" | "open" {
  if (!t.locked) return "none";
  return lockStatus().unlocked.includes(t.id) ? "open" : "locked";
}

const lockIcon = (t: Tab) => ({ none: "", locked: '<span class="tlock">🔒</span>', open: '<span class="tlock">🔓</span>' })[lockState(t)];
const authIcon = (t: Tab) => (isAuthorized(t.id) ? `<span class="tauth" title="${tr("tab.authed")}">🤖</span>` : "");
const countOf = (t: Tab) => (lockState(t) === "locked" ? "" : `<span class="tcount">${counts.get(t.id) ?? 0}</span>`);

/** 所有分頁（密碼管理視窗用） */
export function allTabs(): Tab[] {
  return list;
}

/** 上方要顯示的分頁：前 MAX_VISIBLE 個；目前分頁不在其中時，換掉最後一個。 */
export function visibleTabs(all: Tab[], active: string): Tab[] {
  if (all.length <= MAX_VISIBLE) return all.slice();
  const v = all.slice(0, MAX_VISIBLE);
  if (!v.some((t) => t.id === active)) v[MAX_VISIBLE - 1] = all.find((t) => t.id === active) ?? v[MAX_VISIBLE - 1];
  return v;
}

function render() {
  if (renaming) return;
  const vis = visibleTabs(list, activeId);
  const hidden = list.length - vis.length;
  $("tabs").innerHTML =
    vis
      .map(
        (t) =>
          `<div class="tab${t.id === activeId ? " on" : ""}" data-id="${esc(t.id)}" title="${tr("tab.rename.title")}">` +
          `${lockIcon(t)}${authIcon(t)}<span class="tname">${esc(t.name)}</span>${countOf(t)}` +
          `<button class="tx" type="button" title="${tr("tab.delete.title")}">✕</button></div>`,
      )
      .join("") +
    `<button class="tab-more" type="button" title="${tr("tab.manage")}">⋯${hidden ? tr("tab.more", { n: hidden }) : ""}</button>` +
    `<button class="tab-add" type="button" title="${tr("tab.add.title")}">＋</button>`;
  if (tabMenuOpen()) renderMenu();
}

function renderMenu() {
  // 拉寬的把手（menuGrips 加的）重畫時留著
  const grips = [...$("tabMenu").querySelectorAll(".dlg-grip")];
  $("tabMenu").innerHTML =
    `<div class="tm-title">${tr("tab.manage.head", { n: list.length, max: MAX_VISIBLE })}</div><div class="tm-list">` +
    list
      .map(
        (t, i) =>
          `<div class="tm-row${t.id === activeId ? " on" : ""}${i === MAX_VISIBLE ? " tm-sep" : ""}" data-id="${esc(t.id)}">` +
          `${lockIcon(t)}${authIcon(t)}<span class="tm-name">${esc(t.name)}</span>${countOf(t)}` +
          `<button type="button" class="tm-b" data-act="up" title="${tr("tab.up")}"${i === 0 ? " disabled" : ""}>↑</button>` +
          `<button type="button" class="tm-b" data-act="down" title="${tr("tab.down")}"${i === list.length - 1 ? " disabled" : ""}>↓</button>` +
          `<button type="button" class="tm-b" data-act="ren" title="${tr("tab.rename")}">✎</button>` +
          `<button type="button" class="tm-b" data-act="dup" title="${tr(t.locked ? "tab.dup.prot" : "tab.dup")}"${t.locked ? " disabled" : ""}>⧉</button>` +
          `<button type="button" class="tm-b lock ${lockState(t)}" data-act="lock" title="${tr(({ none: "tab.lock", locked: "tab.unlock", open: "tab.relock" } as const)[lockState(t)])}">${lockState(t) === "open" ? "🔓" : "🔒"}</button>` +
          `<button type="button" class="tm-b del" data-act="del" title="${tr("tab.del")}">✕</button></div>`,
      )
      .join("") +
    `</div><button type="button" class="tm-add" data-act="add">${tr("tab.addBtn")}</button>` +
    `<button type="button" class="tm-add tm-mgr" data-act="manager">▤ ${tr("act.tabManager")}</button>` +
    `<button type="button" class="tm-add" data-act="library">🗂 ${tr("act.library")}</button>`;
  $("tabMenu").append(...grips);
}

const MENU_MIN = 320;
const setMenuW = (px: number) => document.documentElement.style.setProperty("--dlg-tabmenu", `${px}px`);

/**
 * 分頁管理選單的左右兩個把手。選單用 right 定位（右邊對齊「⋯」），所以：
 * 拖左邊緣只改寬度（右邊不動）；拖右邊緣同時改寬度與 right（左邊不動）。雙擊恢復預設寬度。
 */
function menuGrips(m: HTMLElement) {
  setMenuW(settings.get().dlgPx.tabmenu);
  const save = (px: number) => settings.set({ dlgPx: { ...settings.get().dlgPx, tabmenu: px } });
  for (const side of ["l", "r"] as const) {
    const h = document.createElement("div");
    h.className = `dlg-grip ${side}`;
    h.title = tr("dlg.resize");
    h.dataset.i18nTitle = "dlg.resize";
    m.appendChild(h);
    h.addEventListener("dblclick", () => {
      setMenuW(0);
      save(0);
    });
    h.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      h.setPointerCapture(e.pointerId);
      const x0 = e.clientX;
      const w0 = m.getBoundingClientRect().width;
      const r0 = parseFloat(m.style.right) || 8;
      document.body.classList.add("dlg-resizing");
      const move = (ev: PointerEvent) => {
        const dx = ev.clientX - x0;
        if (side === "l") return setMenuW(Math.max(MENU_MIN, Math.round(w0 - dx)));
        // 右邊緣跟著滑鼠（寬度不小於預設、不超出畫面右邊）
        const r = Math.max(8, r0 - (Math.max(MENU_MIN, w0 + dx) - w0));
        setMenuW(Math.round(w0 + (r0 - r)));
        m.style.right = `${r}px`;
      };
      const up = () => {
        h.removeEventListener("pointermove", move);
        document.body.classList.remove("dlg-resizing");
        const real = Math.round(m.getBoundingClientRect().width);
        setMenuW(real);
        save(real);
      };
      h.addEventListener("pointermove", move);
      h.addEventListener("pointerup", up, { once: true });
      h.addEventListener("pointercancel", up, { once: true });
    });
  }
}

export function tabMenuOpen(): boolean {
  return $("tabMenu").classList.contains("show");
}

export function closeTabMenu(): void {
  $("tabMenu").classList.remove("show");
}

function openTabMenu(anchor: HTMLElement) {
  renderMenu();
  const m = $("tabMenu");
  m.classList.add("show");
  const r = anchor.getBoundingClientRect();
  // 右邊對齊「⋯」按鈕，往左拉寬（把手在左邊緣）
  m.style.left = "auto";
  m.style.right = `${Math.max(8, Math.min(window.innerWidth - m.offsetWidth - 8, window.innerWidth - r.right))}px`;
  m.style.top = `${r.bottom + 6}px`;
}

/** 重新讀取分頁清單與節點數。 */
export async function refreshTabs(): Promise<void> {
  [list, counts, activeId] = await Promise.all([api.tabs.list(), api.tabs.nodeCounts(), api.tabs.active(), refreshLockStatus()]);
  render();
  for (const fn of changeListeners) fn();
}

/** 重新讀取分頁並載入目前分頁（匯入之後用）。 */
export async function reloadActive(): Promise<void> {
  await refreshTabs();
  const t = activeTab();
  if (t) await hooks.change(t);
}

export function activeTab(): Tab | undefined {
  return list.find((t) => t.id === activeId);
}

/** 切換到指定分頁，等它載入完成。 */
export async function switchTo(id: string): Promise<void> {
  if (id === activeId) return;
  await hooks.before();
  await api.tabs.setActive(id);
  await refreshTabs();
  const t = activeTab();
  if (t) await hooks.change(t);
}

/** 新增分頁；name：直接用這個名稱（AI 助手用），不給時用預設名稱並進入改名 */
export async function addTab(encrypted = false, name?: string) {
  if (encrypted && !lockStatus().has_password) return toast(tr("tab.needPw"));
  await hooks.before();
  const t = await api.tabs.create(name?.trim().slice(0, 24) || tr(encrypted ? "tab.encName" : "tab.newName"));
  await api.tabs.setActive(t.id);
  await refreshTabs();
  await hooks.change(t);
  if (encrypted && !(await protectNewTab(t.id))) {
    // 沒有輸入密碼：把剛建立的空分頁拿掉
    await api.tabs.remove(t.id);
    hooks.deleted(t.id);
    await refreshTabs();
    const cur = activeTab();
    if (cur) await hooks.change(cur);
    return toast(tr("tab.encCancel"));
  }
  if (!name) renameInline(t.id);
}

/** [+] 選單 */
function openAddMenu(anchor: HTMLElement) {
  const run = (p: Promise<void>) => p.catch((err: Error) => toast(err.message));
  openPopMenu(anchor, [
    { sep: tr("tab.menu.new") },
    { icon: "◻", label: tr("tab.menu.blank"), hint: "Enter", run: () => run(addTab()) },
    { icon: "🔒", label: tr("tab.menu.enc"), hint: tr(lockStatus().has_password ? "tab.menu.encHint" : "tab.menu.needPw"), run: () => run(addTab(true)) },
    { sep: tr("tab.menu.from") },
    // 從文件建立要用 AI：關閉 AI 時不列出
    ...(settings.get().aiOff ? [] : [{ icon: "📄", label: tr("tab.menu.doc"), hint: tr("tab.menu.docHint"), run: () => hooks.fromDoc() }]),
    { icon: "💬", label: tr("act.chatImport"), hint: tr("tab.menu.chatsHint"), run: () => hooks.fromChats() },
    { icon: "⇩", label: tr("tab.menu.json"), hint: tr("tab.menu.jsonHint"), run: () => hooks.importJson() },
    { sep: "" },
    { icon: "▤", label: tr("act.tabManager"), hint: tr("tab.menu.managerHint"), run: () => hooks.manager() },
    { icon: "🗂", label: tr("act.library"), hint: tr("tab.menu.libraryHint"), run: () => hooks.library() },
  ]);
}

async function deleteTab(id: string) {
  const t = list.find((x) => x.id === id);
  if (!t) return;
  if (list.length <= 1) return toast(tr("tab.keepOne"));
  const n = counts.get(id) ?? 0;
  const ok = await ask({
    title: tr("tab.del.title"),
    msg: n ? tr("tab.del.msgN", { name: t.name, n }) : tr("tab.del.msg", { name: t.name }),
    ok: tr("tab.del"),
    danger: true,
  });
  if (!ok) return;
  const r = await deleteTabs([id]);
  if (r.failed.length) return toast(r.failed[0]);
  if (r.deleted) toast(tr("tab.deleted", { name: t.name }));
}

/**
 * 一次刪除好幾個分頁（分頁管理視窗；呼叫端先確認過）。至少留一個分頁；刪到目前分頁時切到剩下的分頁。
 * 加密的分頁會先問一次密碼；沒有輸入密碼或刪不掉的記在 failed。
 */
export async function deleteTabs(ids: string[]): Promise<{ deleted: number; failed: string[] }> {
  const keep = list.filter((t) => !ids.includes(t.id));
  if (!keep.length) throw new Error(tr("tab.keepOne"));
  const wasActive = ids.includes(activeId);
  if (wasActive) await hooks.before();
  let deleted = 0;
  const failed: string[] = [];
  const nameOf = (id: string) => list.find((t) => t.id === id)?.name ?? "";
  // 加密的分頁一律要重新輸入密碼（只問一次）；用第一個加密分頁的刪除確認密碼，密碼錯時對話框留著
  const locked = ids.filter((id) => list.find((t) => t.id === id)?.locked);
  let pw: string | null = null;
  if (locked.length) {
    const ok = await withPasswordAlways(tr("tab.del.pw", { n: locked.length }), async (p) => {
      await api.tabs.remove(locked[0], p);
      pw = p;
    });
    if (ok) {
      hooks.deleted(locked[0]);
      deleted++;
    }
  }
  for (const id of ids) {
    if (pw !== null && id === locked[0]) continue;
    const isLocked = locked.includes(id);
    if (isLocked && pw === null) {
      failed.push(`${nameOf(id)}：${tr("tab.del.pwSkip")}`);
      continue;
    }
    try {
      await api.tabs.remove(id, isLocked ? pw : null);
      hooks.deleted(id);
      deleted++;
    } catch (e) {
      failed.push(`${nameOf(id)}：${(e as Error).message}`);
    }
  }
  await refreshTabs();
  if (wasActive && !list.some((t) => t.id === activeId && ids.includes(t.id))) {
    const next = activeTab();
    if (next) await hooks.change(next);
  }
  return { deleted, failed };
}

/** 把這些分頁移到最前面（照它們原本的先後） */
export async function moveToFront(ids: string[]): Promise<void> {
  const order = list.filter((t) => ids.includes(t.id)).map((t) => t.id);
  for (let i = 0; i < order.length; i++) await api.tabs.move(order[i], i);
  await refreshTabs();
}

async function moveTab(id: string, delta: number) {
  const i = list.findIndex((t) => t.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= list.length) return;
  await api.tabs.move(id, j);
  await refreshTabs();
}

/** 把名稱換成輸入框就地改名：Enter 或離開輸入框確定，Esc 取消。 */
function beginRename(span: HTMLElement, id: string, afterDone: () => void) {
  const t = list.find((x) => x.id === id);
  if (!t) return;
  const inp = document.createElement("input");
  inp.className = "tinput";
  inp.value = t.name;
  inp.maxLength = NAME_MAX;
  span.replaceWith(inp);
  inp.focus();
  inp.select();
  let done = false;
  const finish = async (save: boolean) => {
    if (done) return;
    done = true;
    const v = inp.value.trim();
    try {
      if (save && v && v !== t.name) await api.tabs.rename(id, v);
    } catch (e) {
      toast((e as Error).message);
    }
    afterDone();
    await refreshTabs();
  };
  inp.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") {
      e.preventDefault();
      void finish(true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      void finish(false);
    }
  });
  inp.addEventListener("blur", () => void finish(true));
  inp.addEventListener("click", (e) => e.stopPropagation());
  inp.addEventListener("dblclick", (e) => e.stopPropagation());
}

function renameInline(id: string) {
  const span = $("tabs").querySelector<HTMLElement>(`.tab[data-id="${CSS.escape(id)}"] .tname`);
  if (!span) return;
  renaming = true;
  beginRename(span, id, () => (renaming = false));
}

/** 複製成新分頁（放在原分頁右邊，不切換過去）；回傳新分頁的名稱。quiet：不顯示提示（批量複製時） */
export async function duplicateTab(id: string, quiet = false): Promise<string> {
  const src = list.find((x) => x.id === id);
  if (!src) throw new Error(tr("tab.dup.none"));
  const name = [...tr("tab.dup.name", { name: src.name })].slice(0, NAME_MAX).join("");
  const made = await api.tabs.duplicate(id, name);
  await refreshTabs();
  if (!quiet) toast(tr("tab.dup.done", { name: made.name }));
  return made.name;
}

/** 改名（AI 助手用；名稱最多 NAME_MAX 字） */
export async function renameTab(id: string, name: string): Promise<void> {
  const v = [...name.trim()].slice(0, NAME_MAX).join("");
  if (!v || list.find((x) => x.id === id)?.name === v) return;
  await api.tabs.rename(id, v);
  await refreshTabs();
}

/** 移到第 index 個位置（從 0 開始，超出範圍時放在最前或最後） */
export async function moveTabTo(id: string, index: number): Promise<void> {
  if (!list.some((t) => t.id === id)) return;
  await api.tabs.move(id, Math.max(0, Math.min(list.length - 1, index)));
  await refreshTabs();
}

/** 分頁的右鍵選單 */
function openTabContext(el: HTMLElement, id: string) {
  const t = list.find((x) => x.id === id);
  if (!t) return;
  const st = lockState(t);
  const run = (p: Promise<unknown>) => void p.catch((err: Error) => toast(err.message));
  const authed = isAuthorized(id);
  openPopMenu(el, [
    { icon: "✎", label: tr("tab.rename"), run: () => renameInline(id) },
    { icon: "⧉", label: tr("tab.dup"), hint: t.locked ? tr("tab.dup.prot") : undefined, disabled: t.locked, run: () => run(duplicateTab(id)) },
    { sep: tr("tab.ctx.ai") },
    {
      icon: authed ? "⊘" : "✓",
      label: tr(authed ? "tab.unauth" : "tab.auth"),
      hint: authed ? undefined : tr("tab.auth.hint"),
      run: () => run(authed ? Promise.resolve(setAuthorized(id, false)) : authorizeTab(id)),
    },
    { sep: "" },
    { icon: st === "open" ? "🔓" : "🔒", label: tr(({ none: "tab.lock", locked: "tab.unlock", open: "tab.relock" } as const)[st]), run: () => run(st === "none" ? protectTab(id) : st === "locked" ? unlockTab(id) : relockTab(id)) },
    { icon: "✕", label: tr("tab.del"), run: () => run(deleteTab(id)) },
  ]);
}

/** 授權前說明會發生什麼，確認後才授權 */
async function authorizeTab(id: string) {
  const t = list.find((x) => x.id === id);
  if (!t) return;
  if (await ask({ title: tr("auto.authorize"), msg: tr("auto.authorize.msg", { name: t.name }), ok: tr("auto.authorize.ok") })) setAuthorized(id, true);
}

export async function initTabs(h: TabHooks): Promise<void> {
  onLangChange(() => void refreshTabs().catch(() => {}));
  hooks = h;
  const run = (p: Promise<void>) => p.catch((err: Error) => toast(err.message));

  $("tabs").addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const add = target.closest<HTMLElement>(".tab-add");
    if (add) return openAddMenu(add);
    const more = target.closest<HTMLElement>(".tab-more");
    if (more) return tabMenuOpen() ? closeTabMenu() : openTabMenu(more);
    const tab = target.closest<HTMLElement>(".tab");
    if (!tab?.dataset.id || renaming) return;
    if (target.closest(".tx")) return run(deleteTab(tab.dataset.id));
    if (tab.dataset.id !== activeId) sfx("tab");
    run(switchTo(tab.dataset.id));
  });
  $("tabs").addEventListener("contextmenu", (e) => {
    const tab = (e.target as HTMLElement).closest<HTMLElement>(".tab");
    if (!tab?.dataset.id || renaming) return;
    e.preventDefault();
    openTabContext(tab, tab.dataset.id);
  });
  settings.subscribe(() => render());
  $("tabs").addEventListener("dblclick", (e) => {
    const tab = (e.target as HTMLElement).closest<HTMLElement>(".tab");
    if (tab?.dataset.id && !(e.target as HTMLElement).closest(".tx")) renameInline(tab.dataset.id);
  });

  $("tabMenu").addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const b = target.closest<HTMLElement>("[data-act]");
    if (b?.dataset.act === "add") {
      closeTabMenu();
      return openAddMenu($("tabs").querySelector<HTMLElement>(".tab-add") ?? b);
    }
    if (b?.dataset.act === "manager") {
      closeTabMenu();
      return hooks.manager();
    }
    if (b?.dataset.act === "library") {
      closeTabMenu();
      return hooks.library();
    }
    const row = target.closest<HTMLElement>(".tm-row");
    const id = row?.dataset.id;
    if (!row || !id) return;
    if (!b) {
      closeTabMenu();
      if (id !== activeId) sfx("tab");
      return run(switchTo(id));
    }
    const act = b.dataset.act;
    if (act === "up" || act === "down") run(moveTab(id, act === "up" ? -1 : 1));
    else if (act === "del") {
      closeTabMenu();
      run(deleteTab(id));
    } else if (act === "ren") beginRename(row.querySelector<HTMLElement>(".tm-name")!, id, () => {});
    else if (act === "dup") {
      closeTabMenu();
      run(duplicateTab(id).then(() => {}));
    }
    else if (act === "lock") {
      const t = list.find((x) => x.id === id)!;
      closeTabMenu();
      const st = lockState(t);
      run(st === "none" ? protectTab(id) : st === "locked" ? unlockTab(id) : relockTab(id));
    }
  });
  // 分頁管理選單：拖曳左右邊緣拉寬（寬度記在設定）；拉到超出畫面左邊時整個往右移
  menuGrips($("tabMenu"));
  new ResizeObserver(() => {
    const m = $("tabMenu");
    if (!tabMenuOpen()) return;
    const over = 8 - m.getBoundingClientRect().left;
    if (over > 0) m.style.right = `${Math.max(8, parseFloat(m.style.right || "8") - over)}px`;
  }).observe($("tabMenu"));
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (tabMenuOpen() && !(e.target as Element).closest("#tabMenu, .tab-more")) closeTabMenu();
    },
    true,
  );

  await refreshTabs();
  const t = activeTab();
  if (t) hooks.change(t);
}

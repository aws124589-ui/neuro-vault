/**
 * 「💬 對話搬家」視窗（Bring Your Chats）：把其他 AI 的對話搬進新分頁的對話紀錄，之後可以在「對話」接著聊。
 * - 匯出檔：ChatGPT、Claude（zip 或 conversations.json）、Gemini（Google Takeout 的 JSON），或對話文字檔；可以拖進視窗。
 *   大檔由後端邊讀邊切段，這裡一次拿一小批做出清單；搬家時才重新讀勾選的那幾段（io/chat-import/stream）
 * - 貼上文字：使用者自己在瀏覽器打開分享頁、全選複製貼上（不自動抓網頁，各家服務條款不允許）。
 *   貼上時先看剪貼簿裡的 HTML（認得出網頁結構就照結構分問答），認不出才用文字裡的發言標記
 * - 已經搬過的對話（同來源、同 id）標出來，預設不勾選
 * 讀檔與解析在 io/chat-import；這裡只負責畫面。
 */
import { aiReady } from "../ai/client";
import * as api from "../data/api";
import type { PickedFile } from "../data/types";
import { UserError } from "../doc/errors";
import { type ChatSource, parsePasted, parsePastedHtml, readExport } from "../io/chat-import";
import { buildIndex, type ChatEntry, type ExportReader, loadChats, toEntry } from "../io/chat-import/stream";
import { secPerChat } from "./chat-organize";
import { addChatNodes } from "../app/chat-nodes";
import { lockStatus } from "../app/lock-flow";
import { activeTab, allTabs } from "./tabs";
import { ask } from "./dialog";
import { $ } from "./dom";
import { toast } from "./toast";
import { t as tr } from "../i18n";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

type State = "pick" | "busy" | "error" | "list";
type PickTab = "file" | "paste";

/** 對話很多時預設不勾選，讓使用者挑 */
const AUTO_CHECK_MAX = 20;
/** 勾選「同時整理」超過這麼多段時，先提醒預估時間 */
const ORGANIZE_WARN = 20;
/** 清單最多畫幾列（其餘用搜尋縮小） */
const SHOW_MAX = 300;
const TAB_NAME_MAX = 24;

export interface ChatImportHooks {
  /** 搬家前（存好目前的編輯） */
  before(): Promise<void>;
  /**
   * 搬完：切到新分頁；organize 有值時接著整理這些對話；chatNodes：已經（或整理時會）建立對話節點，
   * 這時留在圖上，否則打開第一段對話
   */
  after(tabId: string, firstChat: string | null, organize: string[] | null, chatNodes: boolean): Promise<void>;
  locked(): boolean;
}

let hooks: ChatImportHooks;
let state: State = "pick";
let pickTab: PickTab = "file";
let source: ChatSource | null = null;
let fileName = "";
let entries: ChatEntry[] = [];
let picked = new Set<number>();
let filter = "";
let hideDup = false;
/** 搬到哪裡：空字串是新分頁，否則是現有分頁的 id（增量搬家：已經搬過的對話預設不勾） */
let into = "";
let errMsg: { msg: string; tip?: string } | null = null;
/** 後端打開的匯出檔（大檔）；搬完或換檔時關掉 */
let session: string | null = null;
let reader: ExportReader | null = null;
/** 搬完後用 AI 整理成節點（AI 設定好時預設勾選） */
let organize = true;
/** 每段對話建立一個對話節點（雙擊打開原始對話） */
let chatNodes = true;
/** 貼上頁的輸入（切換頁籤時保留） */
const paste = { title: "", text: "" };
/** 貼上時剪貼簿裡的 HTML，以及貼上後的文字（文字被改過就不再用 HTML） */
let pasteHtml = { html: "", text: "" };
/** 貼上的對話是依哪一家的網頁結構辨識的（顯示用） */
let pageSource: string | null = null;

export const chatImportOpen = () => $("cimDlg").classList.contains("show");

export function openChatImport(): void {
  if (hooks.locked()) return toast(tr("cim.locked"));
  $("cimDlg").classList.add("show");
  if (state !== "busy" && state !== "list") {
    state = "pick";
    render();
  }
}

export function closeChatImport(): void {
  $("cimDlg").classList.remove("show");
}

function closeSession() {
  if (session) void api.chatExport.close(session).catch(() => {});
  session = null;
  reader = null;
}

const fmtDate = (ms: number | null | undefined) => {
  if (!ms) return "";
  const d = new Date(ms);
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
};

/** 可以搬進去的現有分頁：鎖定中（還沒解鎖）的不行 */
function openTabs() {
  const unlocked = new Set(lockStatus().unlocked);
  return allTabs().filter((t) => !t.locked || unlocked.has(t.id));
}

/** 「搬進目前分頁」：目前的分頁看得到內容（不是鎖定中）時才有 */
function curOption(): string {
  const cur = activeTab();
  if (!cur || !openTabs().some((t) => t.id === cur.id)) return "";
  return `<option value="${esc(cur.id)}"${cur.id === into ? " selected" : ""}>${esc(tr("cim.into.cur", { tab: cur.name }))}</option>`;
}

function defaultTabName(): string {
  const name = source ? tr("cim.tabName", { src: source.name }) : entries.length === 1 ? `💬 ${entries[0].title}` : tr("cim.tabName", { src: tr("cim.paste") });
  return name.slice(0, TAB_NAME_MAX);
}

/** 讀取中：進度條與說明 */
function busy(text: string, pct: number | null) {
  if (state !== "busy") {
    state = "busy";
    render();
  }
  $("cimStep").textContent = text;
  $("cimBar").style.width = pct == null ? "0" : `${Math.round(pct * 100)}%`;
}

function render() {
  const ok = $<HTMLButtonElement>("cimOk");
  const body = $("cimBody");
  // 清單時：上方（摘要、篩選）與下方（選項）固定，只有清單捲動
  body.classList.toggle("cim-listing", state === "list");
  $("cimTitle").textContent = state === "list" && fileName ? tr("cim.titleFile", { name: fileName }) : tr("cim.title");
  $("cimCancel").textContent = tr(state === "list" ? "cim.back" : "common.close");
  ok.style.display = state === "list" || (state === "pick" && pickTab === "paste") ? "" : "none";
  // 搬到哪裡：放在底部按鈕旁邊，清單很長時不用捲到最下面才看得到
  $("cimTarget").innerHTML =
    state === "list"
      ? `<select id="cimInto" title="${esc(tr(into ? "cim.after.into" : "cim.after"))}"><option value="">${tr("cim.target")}</option>${curOption()}<optgroup label="${tr("cim.into.group")}">` +
        openTabs()
          .filter((t) => t.id !== activeTab()?.id)
          .map((t) => `<option value="${esc(t.id)}"${t.id === into ? " selected" : ""}>${esc(t.name)}</option>`)
          .join("") +
        `</optgroup></select><input id="cimTab" type="text" autocomplete="off" maxlength="${TAB_NAME_MAX}" value="${esc(defaultTabName())}" title="${esc(tr("cim.tabName.title"))}"${into ? " hidden" : ""}>`
      : "";
  ok.disabled = false;
  if (state === "pick") {
    ok.textContent = tr("cim.parse");
    const tabs = (["file", "paste"] as PickTab[])
      .map((k) => `<button type="button" data-ctab="${k}"${k === pickTab ? ' class="on"' : ""}>${tr(k === "file" ? "cim.tab.file" : "cim.tab.paste")}</button>`)
      .join("");
    body.innerHTML =
      `<div class="cim-tabs">${tabs}</div>` +
      (pickTab === "file"
        ? `<div class="imp-drop" id="cimDrop"><div class="imp-big">💬</div><div>${tr("cim.drop")}</div><small>${tr("cim.drop.kinds")}</small></div>` +
          `<div class="imp-note">${tr("cim.howto")}</div>`
        : `<input id="cimName" class="cim-name" type="text" autocomplete="off" maxlength="60" placeholder="${tr("cim.name.ph")}" value="${esc(paste.title)}">` +
          `<textarea id="cimText" class="cim-text" spellcheck="false" placeholder="${tr("cim.text.ph")}">${esc(paste.text)}</textarea>` +
          `<div class="imp-note">${tr("cim.text.tip")}</div>`);
  } else if (state === "busy") {
    body.innerHTML = '<div class="imp-prog"><i id="cimBar"></i></div><div id="cimStep" class="imp-step"></div>';
  } else if (state === "error") {
    body.innerHTML =
      `<div class="imp-err">✘ ${esc(errMsg?.msg ?? "")}</div>` +
      (errMsg?.tip ? `<div class="imp-note">${esc(errMsg.tip)}</div>` : "") +
      `<button type="button" class="imp-retry" id="cimRetry">${tr("cim.retry")}</button>`;
  } else {
    const n = entries[0]?.count ?? 0;
    const head = source ? tr("cim.found", { src: source.name, n: entries.length.toLocaleString() }) : pageSource ? tr("cim.foundPage", { src: pageSource, n }) : tr("cim.foundPaste", { n });
    const dups = entries.filter((e) => e.dup).length;
    body.innerHTML =
      `<div class="cim-top"><div class="imp-sum"><b>${esc(head)}</b></div>` +
      (dups ? `<label class="cim-org cim-dup"><input type="checkbox" id="cimHideDup"${hideDup ? " checked" : ""}><span>${tr("cim.hideDup", { n: dups })}</span></label>` : "") +
      `<div class="imp-bar2"><input id="cimFilter" type="text" autocomplete="off" placeholder="${tr("cim.filter.ph")}" value="${esc(filter)}"><span id="cimCount"></span>` +
      `<button type="button" data-cim="all">${tr("doc.all")}</button><button type="button" data-cim="none">${tr("doc.none")}</button></div></div>` +
      '<div class="imp-list" id="cimList"></div>' +
      // 選項固定在下方；說明放在滑鼠提示，少佔高度
      `<div class="cim-opts"><label class="cim-org" title="${esc(tr("cim.nodes.tip"))}"><input type="checkbox" id="cimNodes"${chatNodes ? " checked" : ""}><span>${tr("cim.nodes")}</span></label>` +
      (aiReady()
        ? `<label class="cim-org" title="${esc(tr("cim.org.tip"))}"><input type="checkbox" id="cimOrg"${organize ? " checked" : ""}><span>${tr("cim.org")}</span></label><div id="cimOrgEst" class="imp-warn"></div>`
        : `<label class="cim-org" title="${esc(tr("cim.org.noAi"))}"><input type="checkbox" disabled><span>${tr("cim.org")}</span></label>`) +
      `</div>`;
    renderList();
  }
}

/** 目前篩選出來的對話（索引） */
function shown(): number[] {
  const q = filter.trim().toLowerCase();
  const out: number[] = [];
  entries.forEach((e, i) => {
    if (hideDup && e.dup) return;
    if (q && !e.title.toLowerCase().includes(q) && !e.first.toLowerCase().includes(q)) return;
    out.push(i);
  });
  return out;
}

function renderList() {
  const rows = shown();
  $("cimList").innerHTML =
    rows
      .slice(0, SHOW_MAX)
      .map((i) => {
        const e = entries[i];
        const meta = [fmtDate(e.updated_at ?? e.created_at), tr("chat.hist.count", { n: e.count }), e.model ?? "", e.origin_url ?? ""].filter(Boolean).join(" · ");
        return (
          `<label class="imp-row${e.dup ? " is-dup" : ""}"><input type="checkbox" data-i="${i}"${picked.has(i) ? " checked" : ""}>` +
          `<span class="imp-c"><b class="cim-t">${e.dup ? `<i class="cim-dupt">${esc(tr("cim.dup", { tab: e.dup }))}</i>` : ""}${esc(e.title)}</b><small>${esc(e.first.slice(0, 90))}</small><em>${esc(meta)}</em></span></label>`
        );
      })
      .join("") +
      (rows.length > SHOW_MAX ? `<div class="imp-note">${tr("cim.more", { n: SHOW_MAX, total: rows.length.toLocaleString() })}</div>` : "") || `<div class="imp-note">${tr("cim.noMatch")}</div>`;
  updateCount();
}

function updateCount() {
  const msgs = [...picked].reduce((a, i) => a + entries[i].count, 0);
  $("cimCount").textContent = tr("cim.count", { n: picked.size.toLocaleString(), total: entries.length.toLocaleString(), msgs: msgs.toLocaleString() });
  const ok = $<HTMLButtonElement>("cimOk");
  const target = into ? openTabs().find((t) => t.id === into) : undefined;
  ok.textContent = target && target.id === activeTab()?.id ? tr("cim.importCur", { n: picked.size.toLocaleString() }) : target ? tr("cim.importInto", { n: picked.size.toLocaleString(), tab: target.name }) : tr("cim.import", { n: picked.size.toLocaleString() });
  ok.disabled = !picked.size;
  const est = document.getElementById("cimOrgEst");
  if (est) est.textContent = organize && picked.size > ORGANIZE_WARN ? tr("cim.org.est", { n: picked.size, m: minutes(picked.size) }) : "";
}

/** 整理 n 段大約要幾分鐘 */
const minutes = (n: number) => Math.max(1, Math.round((n * secPerChat()) / 60));

function fail(e: unknown) {
  errMsg = e instanceof UserError ? { msg: e.message, tip: e.tip } : { msg: (e as Error).message };
  state = "error";
  render();
}

function showList(src: ChatSource | null, name: string, list: ChatEntry[]) {
  if (!list.length) return fail(new UserError(tr("cim.e.empty")));
  source = src;
  pageSource = null;
  fileName = name;
  entries = list.sort((a, b) => (b.updated_at ?? b.created_at ?? 0) - (a.updated_at ?? a.created_at ?? 0));
  const fresh = entries.map((e, i) => (e.dup ? -1 : i)).filter((i) => i >= 0);
  picked = new Set(fresh.length <= AUTO_CHECK_MAX ? fresh : []);
  filter = "";
  hideDup = false;
  state = "list";
  render();
}

/** 已經搬過的對話：標出所在分頁 */
async function markDups(list: ChatEntry[]) {
  const byOrigin = new Map<string, ChatEntry[]>();
  for (const e of list) if (e.origin_id) byOrigin.set(e.origin, [...(byOrigin.get(e.origin) ?? []), e]);
  for (const [origin, es] of byOrigin) {
    for (let i = 0; i < es.length; i += 500) {
      const part = es.slice(i, i + 500);
      const hits = new Map((await api.chats.imported(origin, part.map((e) => e.origin_id!))).map((h) => [h.origin_id, h.tab_name]));
      for (const e of part) e.dup = hits.get(e.origin_id!);
    }
  }
}

/** 讀取選好（或拖進來）的匯出檔 */
export async function loadChatExport(p: PickedFile): Promise<void> {
  closeSession();
  busy(tr("cim.reading"), 0);
  try {
    let src: ChatSource | null;
    let list: ChatEntry[];
    if (/\.(txt|md|markdown)$/i.test(p.name)) {
      // 對話文字檔：小檔，整份讀
      const r = readExport(p.name, await api.chatExport.read(p.token));
      src = r.source;
      list = r.chats.map((c) => toEntry(c, null, true));
    } else {
      const o = await api.chatExport.open(p.token, (pct) => busy(tr("cim.readingPct", { p: Math.round(pct * 100) }), pct));
      session = o.session;
      const sid = o.session;
      reader = { count: o.count, items: async (s, n) => JSON.parse(await api.chatExport.items(sid, s, n)) as unknown[] };
      busy(tr("cim.indexing", { done: 0, total: o.count.toLocaleString() }), 0);
      const r = await buildIndex(reader, (done, total) => busy(tr("cim.indexing", { done: done.toLocaleString(), total: total.toLocaleString() }), done / total));
      src = r.source;
      list = r.entries;
    }
    await markDups(list).catch(() => {});
    showList(src, p.name, list);
  } catch (e) {
    closeSession();
    fail(e);
  }
}

function parsePaste() {
  const opt = { title: paste.title };
  const page = pasteHtml.html && pasteHtml.text === paste.text ? parsePastedHtml(pasteHtml.html, opt) : null;
  const one = page?.chat ?? parsePasted(paste.text, opt);
  if (!one) return toast(tr("cim.text.empty"));
  closeSession();
  showList(null, "", [toEntry(one, null, true)]);
  pageSource = page?.source ?? null;
  render();
}

async function runImport() {
  // 依在匯出檔裡的順序讀，連續的可以一次讀
  const list = [...picked].map((i) => entries[i]).sort((a, b) => (a.elem ?? 0) - (b.elem ?? 0));
  if (!list.length) return;
  const org = organize && aiReady();
  if (org && list.length > ORGANIZE_WARN) {
    const go = await ask({ title: tr("cim.org.manyTitle"), msg: tr("cim.org.many", { n: list.length, m: minutes(list.length) }), ok: tr("cim.org.manyOk") });
    if (!go) return;
  }
  const existing = into ? openTabs().find((t) => t.id === into) : undefined;
  if (into && !existing) {
    into = "";
    render();
    return toast(tr("cim.into.gone"));
  }
  const name = existing ? existing.name : ($<HTMLInputElement>("cimTab").value.trim() || defaultTabName()).slice(0, TAB_NAME_MAX);
  const total = list.length;
  try {
    await hooks.before();
    const tab = existing ?? (await api.tabs.create(name));
    const made: string[] = [];
    let msgs = 0;
    busy(tr("cim.moving", { done: 0, total: total.toLocaleString() }), 0);
    await loadChats(reader, list, source, async (chats, done) => {
      const out = await api.chats.import(tab.id, chats);
      made.push(...out.map((c) => c.id));
      msgs += chats.reduce((a, c) => a + c.messages.length, 0);
      busy(tr("cim.moving", { done: done.toLocaleString(), total: total.toLocaleString() }), done / total);
    });
    closeChatImport();
    closeSession();
    state = "pick";
    entries = [];
    picked.clear();
    paste.text = paste.title = "";
    pasteHtml = { html: "", text: "" };
    // 對話節點：要整理時由整理一起建（放在各自的總覽旁邊），否則現在排成格子
    if (chatNodes && !org) await addChatNodes(tab.id, made, tab.anchor).catch((e: Error) => toast(e.message));
    await hooks.after(tab.id, made[0] ?? null, org ? made : null, chatNodes);
    toast(tr("cim.done", { n: made.length.toLocaleString(), msgs: msgs.toLocaleString(), tab: name }));
  } catch (e) {
    state = "list";
    render();
    toast((e as Error).message);
  }
}

async function pickFile() {
  try {
    const p = await api.chatExport.pick();
    if (p) await loadChatExport(p);
  } catch (e) {
    fail(e);
  }
}

export function initChatImport(h: ChatImportHooks): void {
  hooks = h;
  $("cimClose").addEventListener("click", closeChatImport);
  $("cimCancel").addEventListener("click", () => {
    if (state === "list") {
      closeSession();
      state = "pick";
      render();
    } else if (state !== "busy") closeChatImport();
  });
  $("cimOk").addEventListener("click", () => {
    if (state === "list") void runImport();
    else if (state === "pick" && pickTab === "paste") parsePaste();
  });
  $("cimDlg").addEventListener("mousedown", (e) => {
    if (e.target === $("cimDlg") && state !== "busy") closeChatImport();
  });
  const body = $("cimBody");
  body.addEventListener("click", (e) => {
    const el = e.target as Element;
    const tab = el.closest<HTMLElement>("[data-ctab]");
    if (tab) {
      pickTab = tab.dataset.ctab as PickTab;
      return render();
    }
    if (el.closest("#cimDrop")) return void pickFile();
    if (el.closest("#cimRetry")) {
      state = "pick";
      return render();
    }
    const all = el.closest<HTMLElement>("[data-cim]");
    if (all) {
      // 全選／全不選作用在目前篩選出來的全部對話（包括沒畫出來的）；全選不勾已經搬過的
      for (const i of shown()) {
        if (all.dataset.cim === "none") picked.delete(i);
        else if (!entries[i].dup) picked.add(i);
      }
      return renderList();
    }
  });
  $("cimTarget").addEventListener("change", (e) => {
    const el = e.target as HTMLSelectElement;
    if (el.id !== "cimInto") return;
    into = el.value;
    $("cimTab").hidden = !!into;
    el.title = tr(into ? "cim.after.into" : "cim.after");
    updateCount();
  });
  body.addEventListener("input", (e) => {
    const el = e.target as HTMLInputElement;
    if (el.id === "cimName") paste.title = el.value;
    else if (el.id === "cimText") paste.text = el.value;
    else if (el.id === "cimFilter") {
      filter = el.value;
      renderList();
    }
  });
  // 貼上整段對話時記下剪貼簿的 HTML（只接受把框內全部換掉的貼上，插在中間的不算）
  body.addEventListener("paste", (e) => {
    const el = e.target as HTMLTextAreaElement;
    if (el.id !== "cimText") return;
    const whole = !el.value.trim() || (el.selectionStart === 0 && el.selectionEnd === el.value.length);
    const html = whole ? (e.clipboardData?.getData("text/html") ?? "") : "";
    setTimeout(() => (pasteHtml = { html, text: el.value }));
  });
  body.addEventListener("change", (e) => {
    const el = e.target as HTMLInputElement;
    if (el.id === "cimNodes") {
      chatNodes = el.checked;
      return;
    }
    if (el.id === "cimOrg") {
      organize = el.checked;
      return updateCount();
    }
    if (el.id === "cimHideDup") {
      hideDup = el.checked;
      return renderList();
    }
    if (el.type !== "checkbox" || el.dataset.i == null) return;
    const i = Number(el.dataset.i);
    if (el.checked) picked.add(i);
    else picked.delete(i);
    updateCount();
  });
  // 輸入框裡的按鍵不要觸發畫布快捷鍵
  body.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") closeChatImport();
  });
}

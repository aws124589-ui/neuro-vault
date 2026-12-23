/**
 * 設定頁的「個人知識庫」（技術：RAG 檢索增強）：選嵌入模型、建立索引、試著搜尋、匯入檔案與資料夾、列出與刪除條目。
 * 節點是在節點面板按「寫入個人知識庫」；受密碼保護的分頁不能寫入（docs/data-format.md §2.9）。
 */
import { type PullProgress, cancel, isAborted, kbPull, kbQuery, kbReady, keys, listModels } from "../ai/client";
import { PROVIDERS, type ProviderId, providerName } from "../ai/config";
import { KB_K, KB_ONLINE_KEY, KB_USES, kbToConfig, type KbUse, PULL_SIZE, SUGGESTED_EMBED, hasModel, looksLikeEmbed, recommendedEmbed } from "../ai/kb-config";
import * as api from "../data/api";
import type { KbHit, KbRow } from "../data/types";
import { lang, t } from "../i18n";
import { settings } from "../state/settings";
import { ask } from "./dialog";
import { kbIndexAll, kbIndexing, kbRemove, kbRows, kbStopIndex, onKbChange, refreshKb } from "./kb";
import { NOTE_FORMATS, type NoteFormat } from "../ai/kb-note";
import { inFolder, kbImportFiles, kbImportFolder, kbImportResult, kbImporting, kbStopImport, kbSync } from "./kb-import";
import { registerSection } from "./settings-page";
import { openKbManager } from "./kb-manager";
import { openKbSetup } from "./kb-setup";
import { toast } from "./toast";

export interface KbSettingsHooks {
  /** 跳到來源節點（切換分頁、選取並飛過去） */
  goto(tabId: string, nodeId: string): Promise<void>;
  /** 分頁名稱；分頁不在了回傳 null */
  tabName(tabId: string): string | null;
}

const locale = () => (lang() === "en" ? "en-US" : "zh-TW");
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const body = document.createElement("div");
body.className = "kb-set";

let hooks: KbSettingsHooks;
let models: string[] = [];
let modelErr = "";
/** 個人知識庫另外用的線上服務金鑰已經存了 */
let keySaved = false;
let hits: KbHit[] | null = null;
let query = "";
let searching = false;
/** 讀過模型清單了（「開始使用」才知道 Ollama 有沒有在執行） */
let checked = false;
/** 正在下載的嵌入模型 */
let pulling: { id: string; model: string; p: PullProgress | null } | null = null;
const shown = () => !body.closest<HTMLElement>(".st-sec")?.hidden;

async function loadModels() {
  const s = settings.get();
  try {
    if (s.kb.provider === "online" && !s.kb.online.same) {
      keySaved = await keys.exists(KB_ONLINE_KEY).catch(() => false);
      // 另外設定的服務還沒存金鑰：先不連線（錯誤訊息會叫人去 AI 設定，容易誤會）
      if (!keySaved) {
        models = [];
        modelErr = t("kb.on.needKey");
        checked = true;
        return render();
      }
    }
    const list = await listModels({ ...kbToConfig(s.ai, s.kb), model: "" });
    // 看起來像嵌入模型的排前面
    models = [...list.filter(looksLikeEmbed), ...list.filter((m) => !looksLikeEmbed(m))];
    modelErr = "";
  } catch (e) {
    models = [];
    modelErr = (e as Error).message;
  }
  checked = true;
  render();
}

/** 一鍵下載推薦的嵌入模型（Ollama）；下載完、還沒選嵌入模型時直接選它 */
async function pull(model: string) {
  if (pulling) return;
  pulling = { id: `kb-pull-${Date.now()}`, model, p: null };
  render();
  try {
    await kbPull(
      model,
      (p) => {
        if (pulling) pulling.p = p;
        if (shown()) render();
      },
      pulling.id,
    );
    if (!settings.get().kb.model) useModel(model);
    toast(t("kb.guide.pulled", { model }));
  } catch (e) {
    if (!isAborted(e)) toast(t("kb.guide.pull.e", { err: (e as Error).message }));
  } finally {
    pulling = null;
    await loadModels();
  }
}

/** 「開始使用」：Ollama 在不在、推薦的嵌入模型下載了沒、選了沒、索引建好了沒。每一步沒完成時給一個按鈕 */
function guideHtml(): string {
  const s = settings.get();
  const rec = recommendedEmbed(lang(), kbRows().map((r) => r.title));
  if (s.kb.provider === "lmstudio") return `<div class="ai-note">${t("kb.guide.lmstudio")}</div>`;
  if (s.kb.provider !== "ollama") return "";
  const step = (ok: boolean, text: string, btn = "") => `<li class="${ok ? "ok" : "todo"}"><i>${ok ? "✓" : "○"}</i><span>${text}</span>${btn}</li>`;
  const running = checked && !modelErr;
  const installed = hasModel(models, rec);
  const using = s.kb.model;
  const rows = kbRows();
  const chunks = rows.reduce((a, r) => a + r.chunks, 0);
  const indexed = rows.reduce((a, r) => a + r.indexed, 0);
  let dl = "";
  if (pulling) {
    const p = pulling.p;
    const pct = p?.total ? Math.round((p.completed / p.total) * 100) : 0;
    dl =
      `<div class="kb-bar"><i style="width:${pct}%"></i></div><small>${p?.total ? t("kb.guide.pulling", { pct, model: pulling.model }) : t("kb.guide.pulling0", { status: esc(p?.status ?? "…") })}</small>` +
      `<button type="button" class="st-btn" data-kact="pullStop">${t("common.stop")}</button>`;
  }
  const steps = [
    step(running, running ? t("kb.guide.ollama.ok") : t("kb.guide.ollama.no"), running ? "" : `<button type="button" class="st-btn" data-kact="ollamaSite">${t("kb.guide.ollama.site")}</button><button type="button" class="st-btn" data-kact="models">${t("kb.guide.recheck")}</button>`),
    step(
      installed,
      installed ? t("kb.guide.model.ok", { model: rec }) : t("kb.guide.model.no", { model: rec, size: PULL_SIZE[rec] ?? "" }),
      installed || !running ? "" : pulling ? dl : `<button type="button" class="st-btn" data-kpull="${rec}">${t("kb.guide.model.get", { model: rec })}</button>`,
    ),
    step(!!using, using ? t("kb.guide.use.ok", { model: esc(using) }) : t("kb.guide.use.no", { model: rec }), !using && installed ? `<button type="button" class="st-btn" data-kuse-model="${rec}">${t("kb.guide.use.btn", { model: rec })}</button>` : ""),
    step(
      !!using && chunks > 0 && indexed >= chunks,
      !chunks ? t("kb.guide.index.empty") : indexed < chunks ? (kbIndexing() ? t("kb.set.indexing", { ...kbIndexing()! }) : t("kb.guide.index.pending", { n: chunks - indexed })) : t("kb.guide.index.ok"),
      // 和上面幾步一樣，沒完成的旁邊直接放按鈕
      using && chunks > indexed ? (kbIndexing() ? `<button type="button" class="st-btn" data-kact="stop">${t("common.stop")}</button>` : `<button type="button" class="st-btn" data-kact="index">${t("kb.set.index")}</button>`) : "",
    ),
  ];
  return `<h3 class="th-h kb-guide-h">${t("kb.guide.h")}<button type="button" class="st-btn" data-kact="setup">${t("kbs.open")}</button></h3><p class="st-desc">${t("kb.guide.why")}</p><ol class="kb-guide">${steps.join("")}</ol><div class="ai-sep"></div>`;
}

/** 同步資料夾：路徑、選擇／更換、立即同步、停止同步 */
/** 選用嵌入模型，有還沒索引的段落就開始建立 */
function useModel(model: string) {
  setKb({ model });
  if (kbRows().some((r) => r.indexed < r.chunks)) void kbIndexAll(false);
}

function syncHtml(): string {
  const f = settings.get().kb.folder;
  const busy = !!kbImporting();
  const btns = f
    ? `<button type="button" class="st-btn" data-kact="syncNow"${busy ? " disabled" : ""}>${t("kb.sync.now")}</button>` +
      `<button type="button" class="st-btn" data-kact="syncPick"${busy ? " disabled" : ""}>${t("kb.sync.change")}</button>` +
      `<button type="button" class="st-btn" data-kact="syncOff"${busy ? " disabled" : ""}>${t("kb.sync.off")}</button>`
    : `<button type="button" class="st-btn" data-kact="syncPick">${t("kb.sync.pick")}</button>`;
  return `<div class="st-field"><span><b>${t("kb.sync.h")}</b><small>${f ? `📁 ${esc(f)}<br>${t("kb.sync.auto")}` : t("kb.sync.none")}</small></span>${btns}</div>`;
}

/** 有同步資料夾時：「寫入知識庫」把節點寫成哪種檔案 */
function writeHtml(): string {
  if (!settings.get().kb.folder) return "";
  const fmt = settings.get().kb.writeFormat;
  return (
    `<div class="ai-sep"></div><h3 class="th-h">${t("kb.sync.write.h")}</h3>` +
    `<div class="ai-f"><span>${t("kb.sync.write")}</span><select id="kbWriteFmt">${NOTE_FORMATS.map((x) => `<option value="${x}"${x === fmt ? " selected" : ""}>${t(`kb.sync.write.${x}`)}</option>`).join("")}</select></div><p class="st-desc">${t("kb.sync.write.note")}</p>`
  );
}

/** 總開關：要另外安裝嵌入模型，預設關閉 */
function enableHtml(): string {
  const on = settings.get().kb.enabled;
  return (
    `<label class="sm-row"><span><b>${t("kb.set.enable")}</b><small>${t("kb.set.enable.desc")}</small></span>` +
    `<input type="checkbox" id="kbEnabled"${on ? " checked" : ""}><i class="sw"></i></label>`
  );
}

/** 線上服務：沿用「AI 模型」的線上服務，或另外填一家有 Embedding 模型的服務（位址＋金鑰） */
function onlineHtml(): string {
  const o = settings.get().kb.online;
  return (
    `<label class="sm-row"><span><b>${t("kb.on.same")}</b><small>${t("kb.on.same.desc")}</small></span><input type="checkbox" id="kbOnSame"${o.same ? " checked" : ""}><i class="sw"></i></label>` +
    (o.same
      ? ""
      : `<label class="ai-f"><span>${t("aiset.url")}</span><input id="kbOnUrl" type="text" spellcheck="false" value="${esc(o.url)}"></label>` +
        `<div class="ai-f"><span>${t("aiset.key")}</span><input id="kbOnKey" type="password" autocomplete="off" placeholder="${t(keySaved ? "aiset.key.savedPh" : "aiset.key.ph")}">` +
        `<button type="button" data-kact="keySave">${t("aiset.key.save")}</button>${keySaved ? `<button type="button" data-kact="keyDel">${t("aiset.key.del")}</button>` : ""}</div>` +
        `<div class="ai-note">${t("kb.on.keyNote")}</div>`) +
    `<div class="ai-warn">${t(o.same ? "kb.set.onlineWarn" : "kb.set.onlineWarnOwn")}</div>`
  );
}

/** 「?」說明（LLM 和 Embedding 模型的不同）是否展開 */
let embedHelp = false;

function modelHtml(): string {
  const s = settings.get();
  const opts = [...new Set([...models, s.kb.model].filter(Boolean))];
  return (
    `<h3 class="th-h th-h-help">${t("kb.set.model")}<button type="button" class="th-help" data-kact="embedHelp" title="${t("kb.set.embedHelp.btn")}" aria-expanded="${embedHelp}">?</button></h3>` +
    (embedHelp ? `<div class="ai-note th-help-body">${t("kb.set.embedHelp")}</div>` : "") +
    `<div class="ai-providers">${PROVIDERS.map((id) => `<button type="button" class="ai-prov${id === s.kb.provider ? " on" : ""}" data-kprov="${id}">${providerName(id)}</button>`).join("")}</div>` +
    (s.kb.provider === "online" ? onlineHtml() : `<div class="ai-note">${t("kb.set.localNote", { list: SUGGESTED_EMBED.join(t("common.listSep")) })}</div>`) +
    `<div class="ai-f"><span>${t("aiset.model")}</span><select id="kbModel"><option value="">${t("aiset.pick")}</option>${opts
      .map((m) => `<option value="${esc(m)}"${m === s.kb.model ? " selected" : ""}>${esc(m)}${looksLikeEmbed(m) ? "" : t("kb.set.notEmbed")}</option>`)
      .join("")}</select><button type="button" data-kact="models" title="${t("aiset.refresh")}">↻</button></div>` +
    `<label class="ai-f"><span></span><input id="kbModelText" type="text" spellcheck="false" placeholder="${t("aiset.modelText.ph")}" value="${esc(s.kb.model)}"></label>` +
    (modelErr ? `<div class="ai-warn">✘ ${esc(modelErr)}</div>` : "")
  );
}

/** 用在哪裡：問答、對話、AI 助手各自要不要先查個人知識庫；一次取幾段 */
function useHtml(): string {
  const s = settings.get().kb;
  return (
    `<h3 class="th-h">${t("kb.set.use")}</h3>` +
    KB_USES.map(
      (u) =>
        `<label class="sm-row"><span><b>${t(`kb.set.use.${u}`)}</b><small>${t(`kb.set.use.${u}.desc`)}</small></span>` +
        `<input type="checkbox" data-kuse="${u}"${s.use[u] ? " checked" : ""}><i class="sw"></i></label>`,
    ).join("") +
    // 1～100 段：用數字輸入（對話頁的參考範圍也可以直接改）
    `<div class="ai-f"><span>${t("kb.set.k")}</span><input type="number" id="kbK" min="${KB_K.min}" max="${KB_K.max}" value="${s.k}" style="width: 90px"><small>${t("kb.set.k.hint", { min: KB_K.min, max: KB_K.max, def: KB_K.def })}</small></div>` +
    `<p class="st-desc">${t("kb.set.use.note")}</p>`
  );
}

function statusHtml(): string {
  const rows = kbRows();
  const chunks = rows.reduce((a, r) => a + r.chunks, 0);
  const indexed = rows.reduce((a, r) => a + r.indexed, 0);
  const p = kbIndexing();
  const ready = kbReady();
  const line = t("kb.set.count", { n: rows.length, chunks, indexed });
  const bar = p ? `<div class="kb-bar"><i style="width:${p.total ? Math.round((p.done / p.total) * 100) : 0}%"></i></div><small>${t("kb.set.indexing", { done: p.done, total: p.total })}</small>` : "";
  const btns = p
    ? `<button type="button" class="st-btn" data-kact="stop">${t("common.stop")}</button>`
    : `<button type="button" class="st-btn" data-kact="index"${!ready || indexed >= chunks ? " disabled" : ""}>${t("kb.set.index")}</button>` +
      `<button type="button" class="st-btn" data-kact="rebuild"${!ready || !chunks ? " disabled" : ""}>${t("kb.set.rebuild")}</button>`;
  return (
    `<h3 class="th-h">${t("kb.set.index.h")}</h3>` +
    `<div class="st-field"><span><b>${line}</b><small>${ready ? (indexed < chunks ? t("kb.set.pending", { n: chunks - indexed }) : t("kb.set.allIndexed")) : t("kb.set.needModel")}</small>${bar}</span>${btns}</div>`
  );
}

function searchHtml(): string {
  const list =
    hits === null
      ? ""
      : hits.length
        ? hits
            .map((h) => {
              // 段落開頭是切段時加上的標題，上面已經顯示了
              const text = h.title && h.text.startsWith(h.title + "\n") ? h.text.slice(h.title.length + 1) : h.text;
              return `<div class="kb-hit"><div><b>${esc(h.title || t("common.untitled"))}</b><em>${Math.round(h.score * 100)}%</em>${h.source_label ? `<small>${esc(h.source_label)}</small>` : ""}</div><p>${esc(text.length > 220 ? text.slice(0, 220) + "…" : text)}</p></div>`;
            })
            .join("")
        : `<p class="st-desc">${t("kb.set.noHits")}</p>`;
  return (
    `<h3 class="th-h">${t("kb.set.try")}</h3>` +
    `<div class="ai-f"><input id="kbQuery" type="text" placeholder="${t("kb.set.try.ph")}" value="${esc(query)}"><button type="button" data-kact="search"${!kbReady() || searching ? " disabled" : ""}>${searching ? "…" : t("kb.set.try.go")}</button></div>` +
    list
  );
}

function importHtml(): string {
  const p = kbImporting();
  const r = kbImportResult();
  const btns = p
    ? `<button type="button" class="st-btn" data-kact="impStop">${t("common.stop")}</button>`
    : `<button type="button" class="st-btn" data-kact="impFiles">${t("kb.imp.files")}</button><button type="button" class="st-btn" data-kact="impFolder">${t("kb.imp.folder")}</button>`;
  const status = p
    ? `<div class="kb-bar"><i style="width:${p.total ? Math.round((p.done / p.total) * 100) : 0}%"></i></div><small>${t("kb.imp.running", { done: p.done, total: p.total, name: esc(p.name) })}</small>`
    : r
      ? `<small>${t(r.stopped ? "kb.imp.stopped" : "kb.imp.done", { added: r.added, updated: r.updated, skipped: r.skipped.length })}` +
        (r.removed ? ` ${t("kb.sync.removed", { n: r.removed })}` : "") +
        (r.unsupported ? ` ${t("kb.imp.unsupported", { n: r.unsupported })}` : "") +
        (r.more ? ` ${t("kb.imp.more")}` : "") +
        `</small>`
      : `<small>${t("kb.imp.hint")}</small>`;
  const skipped =
    !p && r?.skipped.length
      ? `<details class="kb-skip"><summary>${t("kb.imp.skipped", { n: r.skipped.length })}</summary><ul>${r.skipped.map((s) => `<li><b>${esc(s.name)}</b>：${esc(s.reason)}</li>`).join("")}</ul></details>`
      : "";
  return `<div class="st-field"><span><b>${t("kb.imp.h")}</b>${status}</span>${btns}</div>${skipped}`;
}

/** 設定頁的清單最多列幾筆（其他的到管理視窗看） */
const SHOWN = 30;

function listHtml(): string {
  const rows = kbRows();
  const manage = `<div class="st-field"><span><b>${t("kbm.open")}</b><small>${t("kbm.open.desc")}</small></span><button type="button" class="st-btn" data-kact="manage">${t("kbm.open.btn")}</button></div>`;
  const head = `<h3 class="th-h">${t("kb.set.list")}</h3>` + syncHtml() + writeHtml() + `<div class="ai-sep"></div><h3 class="th-h">${t("kb.set.items")}</h3>` + importHtml() + manage;
  if (!rows.length) return head + `<p class="st-desc">${t("kb.set.empty")}</p>`;
  // 同步資料夾來的收在一起；各列最近的 SHOWN 筆，其他的到管理視窗看
  const folder = settings.get().kb.folder;
  const synced = folder ? rows.filter((r) => r.source_kind === "file" && inFolder(r.source_uri ?? "", folder)) : [];
  const others = rows.filter((r) => !synced.includes(r));
  const more = (n: number) => (n > SHOWN ? `<p class="st-desc"><a data-kact="manage">${t("kb.set.more", { n: n - SHOWN })}</a></p>` : "");
  return (
    head +
    (synced.length ? `<details class="kb-group"><summary>${t("kb.sync.group", { n: synced.length })}</summary>${rowsHtml(synced.slice(0, SHOWN))}${more(synced.length)}</details>` : "") +
    rowsHtml(others.slice(0, SHOWN)) +
    more(others.length)
  );
}

function rowsHtml(rows: KbRow[]): string {
  const fmt = new Intl.DateTimeFormat(locale(), { dateStyle: "short", timeStyle: "short" });
  return (
    rows
      .map((r) => {
        const tab = r.source_tab_id ? hooks.tabName(r.source_tab_id) : null;
        const file = r.source_kind === "file";
        const nodeSrc = r.source_node_id ? (tab ? `${esc(tab)} · ${esc(r.source_label ?? "")}` : t("kb.set.srcGone")) : "";
        const src = r.source_kind === "node" ? nodeSrc : file ? (nodeSrc ? `${nodeSrc} → ` : "") + `📄 ${esc(r.source_uri ?? "")}` : esc(r.source_uri ?? r.source_kind);
        const state = r.indexed >= r.chunks ? t("kb.set.st.ok") : r.indexed ? t("kb.set.st.part", { n: r.indexed, m: r.chunks }) : t("kb.set.st.none");
        // 節點寫成檔案的：兩個都有
        const go =
          (tab && r.source_node_id ? `<button type="button" class="st-btn" data-kgo="${esc(r.id)}">${t("kb.set.goto")}</button>` : "") +
          (file ? `<button type="button" class="st-btn" data-kopen="${esc(r.id)}">${t("kb.set.open")}</button>` : "");
        return (
          `<div class="st-field"><span><b>${esc(r.title || t("common.untitled"))}</b>` +
          `<small>${src} · ${fmt.format(r.updated_at)} · ${state}</small></span>${go}` +
          `<button type="button" class="st-btn danger" data-kdel="${esc(r.id)}">${t("kb.set.del")}</button></div>`
        );
      })
      .join("")
  );
}

function render() {
  if (!hooks) return;
  // 正在輸入時不要重畫，游標才不會跳掉
  const typing = document.activeElement?.id === "kbQuery" || document.activeElement?.id === "kbModelText";
  if (typing && body.contains(document.activeElement)) return;
  if (!settings.get().kb.enabled) {
    body.innerHTML = enableHtml();
    return;
  }
  body.innerHTML = enableHtml() + '<div class="ai-sep"></div>' + guideHtml() + modelHtml() + '<div class="ai-sep"></div>' + useHtml() + '<div class="ai-sep"></div>' + statusHtml() + '<div class="ai-sep"></div>' + searchHtml() + '<div class="ai-sep"></div>' + listHtml() + `<p class="st-note">${t("kb.set.note")}</p>`;
}

function setKb(p: Partial<ReturnType<typeof settings.get>["kb"]>) {
  settings.set({ kb: { ...settings.get().kb, ...p } });
  hits = null;
  void refreshKb().catch(() => render());
}

async function search() {
  query = (document.getElementById("kbQuery") as HTMLInputElement | null)?.value.trim() ?? "";
  if (!query) return;
  searching = true;
  render();
  try {
    hits = await kbQuery(query, 5);
  } catch (e) {
    toast((e as Error).message);
  } finally {
    searching = false;
    (document.activeElement as HTMLElement | null)?.blur();
    render();
  }
}

/** 選擇（或更換）同步資料夾，選好就同步一次。更換時，舊資料夾同步進來的內容問要不要移除 */
async function pickSyncFolder() {
  const old = settings.get().kb.folder;
  const f = await api.kb.pickSyncFolder(old).catch((e: Error) => void toast(e.message));
  if (!f || f === old) return;
  if (old && !(await removeSynced(old))) return;
  setKb({ folder: f });
  await kbSync(false);
}

async function stopSync() {
  const f = settings.get().kb.folder;
  if (!f || !(await ask({ title: t("kb.sync.off"), msg: t("kb.sync.off.msg", { path: f }), ok: t("kb.sync.off") }))) return;
  if (!(await removeSynced(f))) return;
  setKb({ folder: "" });
}

/** 舊資料夾同步進來的條目：移除或保留（變成一般匯入的檔案）。回傳 false 表示使用者關掉了對話框 */
async function removeSynced(folder: string): Promise<boolean> {
  const ids = kbRows()
    .filter((r) => r.source_kind === "file" && inFolder(r.source_uri ?? "", folder))
    .map((r) => r.id);
  if (!ids.length) return true;
  const remove = await ask({ title: t("kb.sync.keep.title"), msg: t("kb.sync.keep.msg", { n: ids.length }), ok: t("kb.sync.keep.remove"), cancelText: t("kb.sync.keep.keep"), danger: true });
  if (remove) await api.kb.syncRemove(ids).catch((e: Error) => toast(e.message));
  return true;
}

export function initKbSettings(h: KbSettingsHooks): void {
  hooks = h;
  onKbChange(() => shown() && render());
  body.addEventListener("change", (e) => {
    const el = e.target as HTMLInputElement;
    if (el.id === "kbEnabled") {
      setKb({ enabled: el.checked });
      if (el.checked) void loadModels();
      // 第一次打開、還沒選嵌入模型：直接打開設定引導
      if (el.checked && !settings.get().kb.model) openKbSetup(() => void loadModels());
    } else if (el.id === "kbModel" || el.id === "kbModelText") setKb({ model: el.value.trim() });
    else if (el.id === "kbOnSame" || el.id === "kbOnUrl") {
      const o = settings.get().kb.online;
      // 換了服務，原本選的模型不一定還在
      setKb({ online: el.id === "kbOnSame" ? { ...o, same: el.checked } : { ...o, url: el.value.trim() || o.url }, model: "" });
      void loadModels();
    }
    else if (el.id === "kbK") {
      const v = Math.round(Number(el.value));
      const k = Number.isFinite(v) ? Math.min(KB_K.max, Math.max(KB_K.min, v)) : settings.get().kb.k;
      el.value = String(k);
      settings.set({ kb: { ...settings.get().kb, k } });
    }
    else if (el.id === "kbWriteFmt") settings.set({ kb: { ...settings.get().kb, writeFormat: el.value as NoteFormat } });
    else if (el.dataset.kuse) {
      const u = el.dataset.kuse as KbUse;
      settings.set({ kb: { ...settings.get().kb, use: { ...settings.get().kb.use, [u]: el.checked } } });
    }
  });
  body.addEventListener("keydown", (e) => {
    if ((e.target as Element).id === "kbQuery" && e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      void search();
    }
  });
  body.addEventListener("click", async (e) => {
    const el = e.target as Element;
    const prov = el.closest<HTMLElement>("[data-kprov]")?.dataset.kprov as ProviderId | undefined;
    if (prov) {
      setKb({ provider: prov, model: "" });
      return void loadModels();
    }
    const go = el.closest<HTMLElement>("[data-kgo]")?.dataset.kgo;
    if (go) {
      const r = kbRows().find((x) => x.id === go);
      if (r?.source_tab_id && r.source_node_id) await hooks.goto(r.source_tab_id, r.source_node_id);
      return;
    }
    const pm = el.closest<HTMLElement>("[data-kpull]")?.dataset.kpull;
    if (pm) return void pull(pm);
    const um = el.closest<HTMLElement>("[data-kuse-model]")?.dataset.kuseModel;
    if (um) return useModel(models.find((m) => m === um || m.startsWith(um + ":")) ?? um);
    const open = el.closest<HTMLElement>("[data-kopen]")?.dataset.kopen;
    if (open) return void api.kb.openFile(open).catch((err: Error) => toast(err.message));
    const del = el.closest<HTMLElement>("[data-kdel]")?.dataset.kdel;
    if (del) {
      const r = kbRows().find((x) => x.id === del);
      if (!(await ask({ title: t("kb.set.del"), msg: t("kb.set.del.msg", { name: r?.title ?? "" }), ok: t("kb.set.del"), danger: true }))) return;
      await kbRemove([del]).catch((err: Error) => toast(err.message));
      return;
    }
    const act = el.closest<HTMLElement>("[data-kact]")?.dataset.kact;
    if (act === "models") void loadModels();
    else if (act === "setup") openKbSetup(() => void loadModels());
    else if (act === "keySave") {
      try {
        await keys.set(KB_ONLINE_KEY, (body.querySelector<HTMLInputElement>("#kbOnKey")?.value ?? ""));
        keySaved = true;
        toast(t("aiset.keySaved"));
        void loadModels();
      } catch (err) {
        toast((err as Error).message);
      }
    } else if (act === "keyDel") {
      await keys.remove(KB_ONLINE_KEY).catch((err: Error) => toast(err.message));
      keySaved = false;
      toast(t("aiset.keyDeleted"));
      render();
    }
    else if (act === "embedHelp") {
      embedHelp = !embedHelp;
      render();
    }
    else if (act === "index") void kbIndexAll(false);
    else if (act === "rebuild") {
      if (await ask({ title: t("kb.set.rebuild"), msg: t("kb.set.rebuild.msg"), ok: t("kb.set.rebuild") })) void kbIndexAll(false, true);
    } else if (act === "stop") kbStopIndex();
    else if (act === "search") void search();
    else if (act === "impFiles") void kbImportFiles().catch((err: Error) => toast(err.message));
    else if (act === "impFolder") void kbImportFolder().catch((err: Error) => toast(err.message));
    else if (act === "impStop") kbStopImport();
    else if (act === "pullStop" && pulling) void cancel(pulling.id);
    else if (act === "ollamaSite") void api.kb.openOllamaSite().catch((err: Error) => toast(err.message));
    else if (act === "syncNow") void kbSync(false);
    else if (act === "manage") openKbManager();
    else if (act === "syncPick") void pickSyncFolder();
    else if (act === "syncOff") void stopSync();
  });
  registerSection({
    id: "kb",
    order: 56,
    icon: "📚",
    label: "set.sec.kb",
    desc: "set.sec.kb.desc",
    body,
    async onShow() {
      render();
      if (settings.get().kb.enabled) void loadModels();
      await refreshKb().catch((e: Error) => toast(e.message));
    },
  });
}

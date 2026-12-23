/**
 * 個人知識庫管理視窗（檔案多時用）：
 * - 內容：依資料夾（同步資料夾裡的相對路徑）或分頁分組、可以收合；依來源篩選、搜尋標題與路徑；勾選後一起重新匯入、重建索引、刪除
 * - 問題：找不到檔案的條目、同步資料夾裡不在知識庫的檔案（略過的、手動刪掉的）、還沒建立索引的條目，各有一鍵處理
 * - 排除規則：同步資料夾裡不要同步的資料夾、檔名（規則見 Rust kb_commands::excluded）
 * 資料與規則在 Rust；這裡只負責畫面。
 */
import { kbReady } from "../ai/client";
import { cleanExclude } from "../ai/kb-config";
import * as api from "../data/api";
import type { KbRow } from "../data/types";
import { lang, onLangChange, t } from "../i18n";
import { settings } from "../state/settings";
import { ask } from "./dialog";
import { $ } from "./dom";
import { kbIndexAll, kbIndexing, kbRemove, kbRows, onKbChange, refreshKb } from "./kb";
import { inFolder, kbImport, kbImporting, kbSkipReason, kbSync } from "./kb-import";
import { toast } from "./toast";
import { closeRulesAi, openRulesAi, rulesAiOpen } from "./rules-ai";

export interface KbManagerHooks {
  goto(tabId: string, nodeId: string): Promise<void>;
  tabName(tabId: string): string | null;
}

type View = "all" | "problems" | "exclude";
type Source = "all" | "node" | "import" | "sync";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const locale = () => (lang() === "en" ? "en-US" : "zh-TW");
const dirOf = (p: string) => p.replace(/[\\/][^\\/]*$/, "");

let hooks: KbManagerHooks;
let view: View = "all";
let source: Source = "all";
let query = "";
const picked = new Set<string>();
/** 收起來的分組（第一次開啟時，分組很多就全部先收起來） */
const collapsed = new Set<string>();
let firstOpen = true;
let problems: { missing: string[]; unimported: string[] } = { missing: [], unimported: [] };
let busy = false;

export const kbManagerOpen = () => $("kbmDlg").classList.contains("show");

export function openKbManager(v: View = "all"): void {
  view = v;
  picked.clear();
  $("kbmDlg").classList.add("show");
  void reload();
}

export function closeKbManager(): void {
  if (rulesAiOpen()) closeRulesAi();
  $("kbmDlg").classList.remove("show");
}

async function reload() {
  if (!kbManagerOpen()) return;
  await refreshKb().catch(() => {});
  const { folder, exclude } = settings.get().kb;
  const [missing, unimported] = await Promise.all([api.kb.missing().catch(() => []), folder ? api.kb.unimported(folder, exclude).catch(() => []) : Promise.resolve([])]);
  problems = { missing, unimported };
  const alive = new Set(kbRows().map((r) => r.id));
  for (const id of picked) if (!alive.has(id)) picked.delete(id);
  render();
}

/** 條目的來源：從節點（存在資料庫）、同步資料夾、匯入的檔案 */
function sourceOf(r: KbRow): Exclude<Source, "all"> {
  const f = settings.get().kb.folder;
  if (r.source_kind === "file" && f && inFolder(r.source_uri ?? "", f)) return "sync";
  return r.source_kind === "file" ? "import" : "node";
}

/** 分組：節點依分頁、檔案依所在資料夾（同步資料夾裡的用相對路徑） */
function groupOf(r: KbRow): { key: string; label: string } {
  const f = settings.get().kb.folder;
  if (r.source_kind !== "file") {
    const tab = r.source_tab_id ? hooks.tabName(r.source_tab_id) : null;
    return { key: `node:${r.source_tab_id ?? ""}`, label: `📝 ${esc(tab ?? t("kb.set.srcGone"))} <small>${t("kbm.g.node")}</small>` };
  }
  const dir = dirOf(r.source_uri ?? "");
  if (f && inFolder(r.source_uri ?? "", f)) {
    const rel = dir.length > f.replace(/[\\/]+$/, "").length ? dir.slice(f.replace(/[\\/]+$/, "").length + 1) : "";
    return { key: `dir:${dir.toLowerCase()}`, label: `🔄 ${rel ? esc(rel) : t("kbm.g.root")}` };
  }
  return { key: `dir:${dir.toLowerCase()}`, label: `📁 ${esc(dir)}` };
}

const matches = (r: KbRow) => {
  if (source !== "all" && sourceOf(r) !== source) return false;
  if (!query) return true;
  const q = query.toLowerCase();
  const tab = r.source_tab_id ? hooks.tabName(r.source_tab_id) ?? "" : "";
  return [r.title, r.source_uri ?? "", tab, r.source_label ?? ""].some((s) => s.toLowerCase().includes(q));
};

const visible = () => kbRows().filter(matches);

function stateOf(r: KbRow): string {
  if (r.indexed >= r.chunks) return `<span class="kbm-st ok">${t("kb.set.st.ok")}</span>`;
  return `<span class="kbm-st">${r.indexed ? t("kb.set.st.part", { n: r.indexed, m: r.chunks }) : t("kb.set.st.none")}</span>`;
}

function rowHtml(r: KbRow, fmt: Intl.DateTimeFormat): string {
  const tab = r.source_tab_id ? hooks.tabName(r.source_tab_id) : null;
  // 檔案：檔名和標題一樣時不重複；節點寫出去的檔案多寫來源節點
  const file = (r.source_uri ?? "").split(/[\\/]/).pop() ?? "";
  const sub = r.source_kind === "file" ? (file !== r.title ? esc(file) : "") + (r.source_node_id ? ` ← ${esc(tab ?? "")} · ${esc(r.source_label ?? "")}` : "") : esc(r.source_label ?? "");
  const acts =
    (tab && r.source_node_id ? `<button type="button" class="tm-b" data-kgo="${esc(r.id)}" title="${t("kb.set.goto")}">↗</button>` : "") +
    (r.source_kind === "file" ? `<button type="button" class="tm-b" data-kopen="${esc(r.id)}" title="${t("kb.set.open")}">📄</button>` : "");
  return (
    `<div class="kbm-row${picked.has(r.id) ? " sel" : ""}" data-id="${esc(r.id)}" title="${esc(r.source_uri ?? "")}">` +
    `<span class="tmg-chk"><input type="checkbox"${picked.has(r.id) ? " checked" : ""}></span>` +
    `<span class="kbm-t"><b>${esc(r.title || t("common.untitled"))}</b><small>${sub}</small></span>` +
    `<span class="kbm-n">${r.chunks}</span>${stateOf(r)}<span class="kbm-d">${fmt.format(r.updated_at)}</span><span class="tmg-acts">${acts}</span></div>`
  );
}

function listHtml(): string {
  const rows = visible();
  if (!rows.length) return `<div class="ov-empty">${kbRows().length ? t("kbm.noMatch") : t("kb.set.empty")}</div>`;
  const groups = new Map<string, { label: string; rows: KbRow[] }>();
  for (const r of rows) {
    const g = groupOf(r);
    if (!groups.has(g.key)) groups.set(g.key, { label: g.label, rows: [] });
    groups.get(g.key)!.rows.push(r);
  }
  if (firstOpen && groups.size > 8) for (const k of groups.keys()) collapsed.add(k);
  firstOpen = false;
  const fmt = new Intl.DateTimeFormat(locale(), { dateStyle: "short" });
  // 搜尋時全部展開，才看得到結果
  const open = (k: string) => !!query || !collapsed.has(k);
  return [...groups.entries()]
    .sort((a, b) => a[1].label.localeCompare(b[1].label, locale()))
    .map(([k, g]) => {
      const all = g.rows.every((r) => picked.has(r.id));
      const sorted = g.rows.slice().sort((a, b) => a.title.localeCompare(b.title, locale()));
      return (
        `<div class="kbm-g" data-g="${esc(k)}"><span class="tmg-chk"><input type="checkbox" data-gpick${all ? " checked" : ""}></span>` +
        `<button type="button" class="kbm-gt" data-gtoggle>${open(k) ? "▾" : "▸"} ${g.label}</button><span class="kbm-gn">${t("kbm.g.count", { n: g.rows.length })}</span></div>` +
        (open(k) ? sorted.map((r) => rowHtml(r, fmt)).join("") : "")
      );
    })
    .join("");
}

function problemsHtml(): string {
  const rows = kbRows();
  const byId = new Map(rows.map((r) => [r.id, r]));
  const missing = problems.missing.map((id) => byId.get(id)).filter((r): r is KbRow => !!r);
  const unindexed = rows.filter((r) => r.indexed < r.chunks);
  const sec = (title: string, n: number, btn: string, body: string) =>
    `<div class="kbm-p"><div class="kbm-ph"><b>${title}</b><span class="kbm-gn">${t("kbm.g.count", { n })}</span><span class="sp"></span>${n ? btn : ""}</div>${n ? body : `<p class="kbm-ok">✓ ${t("kbm.p.none")}</p>`}</div>`;
  const li = (main: string, sub: string, extra = "") => `<li><span><b>${main}</b><small>${sub}</small></span>${extra}</li>`;
  const cap = <T,>(list: T[]) => list.slice(0, 200);
  return (
    sec(
      t("kbm.p.missing"),
      missing.length,
      `<button type="button" class="st-btn danger" data-pfix="missing">${t("kbm.p.missing.fix")}</button>`,
      `<p class="st-desc">${t("kbm.p.missing.desc")}</p><ul>${cap(missing).map((r) => li(esc(r.title), esc(r.source_uri ?? ""))).join("")}</ul>`,
    ) +
    sec(
      t("kbm.p.unimported"),
      problems.unimported.length,
      `<button type="button" class="st-btn" data-pfix="unimported">${t("kbm.p.unimported.fix")}</button>`,
      `<p class="st-desc">${t("kbm.p.unimported.desc")}</p><ul>${cap(problems.unimported)
        .map((u) => li(esc(u.split(/[\\/]/).pop() ?? u), esc(kbSkipReason(u) ?? t("kbm.p.unimported.why")), `<button type="button" class="tm-b" data-pretry="${esc(u)}">${t("kbm.p.retry")}</button>`))
        .join("")}</ul>`,
    ) +
    sec(
      t("kbm.p.unindexed"),
      unindexed.length,
      `<button type="button" class="st-btn" data-pfix="unindexed"${kbReady() && !kbIndexing() ? "" : " disabled"}>${t("kb.set.index")}</button>`,
      `<p class="st-desc">${kbReady() ? t("kbm.p.unindexed.desc") : t("kb.set.needModel")}</p><ul>${cap(unindexed).map((r) => li(esc(r.title), t("kb.set.st.part", { n: r.indexed, m: r.chunks }))).join("")}</ul>`,
    )
  );
}

function excludeHtml(): string {
  const { folder, exclude } = settings.get().kb;
  return (
    `<div class="kbm-ex"><p class="st-desc">${folder ? t("kbm.ex.desc", { folder: esc(folder) }) : t("kbm.ex.noFolder")}</p>` +
    `<textarea id="kbmExclude" spellcheck="false" placeholder="${t("kbm.ex.ph")}">${esc(exclude.join("\n"))}</textarea>` +
    `<div class="kbm-ex-help">${t("kbm.ex.help")}</div>` +
    `<div class="kbm-ex-btns"><button type="button" class="st-btn" data-exai>${t("ra.open")}</button><button type="button" class="st-btn" data-exsave${folder ? "" : " disabled"}>${t("kbm.ex.save")}</button></div></div>`
  );
}

function render() {
  if (!kbManagerOpen()) return;
  const rows = kbRows();
  const chunks = rows.reduce((a, r) => a + r.chunks, 0);
  const indexed = rows.reduce((a, r) => a + r.indexed, 0);
  $("kbmCount").textContent = t("kb.set.count", { n: rows.length, chunks, indexed });
  const nProblems = problems.missing.length + problems.unimported.length + rows.filter((r) => r.indexed < r.chunks).length;
  $("kbmTabs").innerHTML = (
    [
      ["all", t("kbm.v.all")],
      ["problems", t("kbm.v.problems", { n: nProblems })],
      ["exclude", t("kbm.v.exclude")],
    ] as const
  )
    .map(([v, label]) => `<button type="button" class="${view === v ? "on" : ""}" data-view="${v}">${label}</button>`)
    .join("");
  const srcs: [Source, string][] = [
    ["all", t("kbm.s.all")],
    ["node", t("kbm.s.node")],
    ["import", t("kbm.s.import")],
    ["sync", t("kbm.s.sync")],
  ];
  $("kbmTools").hidden = view !== "all";
  $("kbmSrc").innerHTML = srcs.map(([s, label]) => `<button type="button" class="${source === s ? "on" : ""}" data-src="${s}">${label}</button>`).join("");
  $("kbmBulk").hidden = view !== "all";
  // 輸入中的排除規則不要被重畫掉
  if (view === "exclude" && document.activeElement?.id === "kbmExclude") return;
  $("kbmList").innerHTML = view === "all" ? listHtml() : view === "problems" ? problemsHtml() : excludeHtml();
  renderPicked();
}

function renderPicked() {
  $("kbmPicked").textContent = picked.size ? t("ov.picked", { n: picked.size }) : t("kbm.pickHint");
  document.querySelectorAll<HTMLButtonElement>("#kbmBulk [data-bulk]").forEach((b) => (b.disabled = !picked.size || busy));
}

/** 勾選的條目重新匯入（只有檔案；從節點寫入、存在資料庫的略過） */
async function reimport(uris: string[]) {
  const files = await api.kb.reimport(uris);
  if (!files.length) return toast(t("kbm.reimport.none"));
  await kbImport(files);
}

async function bulk(what: string) {
  const ids = [...picked];
  if (!ids.length || busy) return;
  const rows = kbRows().filter((r) => picked.has(r.id));
  busy = true;
  renderPicked();
  try {
    if (what === "none") picked.clear();
    else if (what === "reimport") {
      const uris = rows.filter((r) => r.source_kind === "file" && r.source_uri).map((r) => r.source_uri!);
      if (uris.length < rows.length) toast(t("kbm.reimport.skip", { n: rows.length - uris.length }));
      await reimport(uris);
    } else if (what === "reindex") {
      if (!kbReady()) return toast(t("kb.set.needModel"));
      await api.kb.clearVectorsFor(ids);
      void kbIndexAll(false);
    } else if (what === "del") {
      const synced = rows.filter((r) => sourceOf(r) === "sync").length;
      const ok = await ask({ title: t("kbm.del.title", { n: ids.length }), msg: t("kbm.del.msg", { n: ids.length }) + (synced ? `\n\n${t("kbm.del.sync", { n: synced })}` : ""), ok: t("kb.set.del"), danger: true });
      if (!ok) return;
      await kbRemove(ids);
      picked.clear();
    }
  } catch (e) {
    toast((e as Error).message);
  } finally {
    busy = false;
    await reload();
  }
}

async function fix(what: string) {
  try {
    if (what === "missing") {
      if (!(await ask({ title: t("kbm.p.missing.fix"), msg: t("kbm.p.missing.ask", { n: problems.missing.length }), ok: t("kbm.p.missing.fix"), danger: true }))) return;
      await kbRemove(problems.missing);
    } else if (what === "unimported") await reimport(problems.unimported);
    else if (what === "unindexed") void kbIndexAll(false);
  } catch (e) {
    toast((e as Error).message);
  }
  await reload();
}

async function saveExclude() {
  const box = document.getElementById("kbmExclude") as HTMLTextAreaElement | null;
  if (!box) return;
  const list = cleanExclude(box.value.split(/\r?\n/));
  settings.set({ kb: { ...settings.get().kb, exclude: list } });
  box.blur();
  toast(t("kbm.ex.saved", { n: list.length }));
  await kbSync(false);
  await reload();
}

export function initKbManager(h: KbManagerHooks): void {
  hooks = h;
  onKbChange(() => kbManagerOpen() && !kbImporting() && render());
  onLangChange(() => kbManagerOpen() && render());
  $("kbmClose").addEventListener("click", closeKbManager);
  $("kbmFilter").addEventListener("input", (e) => {
    query = (e.target as HTMLInputElement).value.trim();
    render();
  });
  $("kbmTabs").addEventListener("click", (e) => {
    const v = (e.target as Element).closest<HTMLElement>("[data-view]")?.dataset.view as View | undefined;
    if (v) {
      view = v;
      void reload();
    }
  });
  $("kbmSrc").addEventListener("click", (e) => {
    const s = (e.target as Element).closest<HTMLElement>("[data-src]")?.dataset.src as Source | undefined;
    if (s) {
      source = s;
      render();
    }
  });
  $("kbmBulk").addEventListener("click", (e) => {
    const b = (e.target as Element).closest<HTMLElement>("[data-bulk]");
    if (b) void bulk(b.dataset.bulk!);
  });
  $("kbmList").addEventListener("click", (e) => {
    const el = e.target as HTMLElement;
    const pf = el.closest<HTMLElement>("[data-pfix]")?.dataset.pfix;
    if (pf) return void fix(pf);
    const retry = el.closest<HTMLElement>("[data-pretry]")?.dataset.pretry;
    if (retry) return void reimport([retry]).then(reload);
    if (el.closest("[data-exsave]")) return void saveExclude();
    if (el.closest("[data-exai]")) {
      // 管理視窗裡還沒儲存的規則也算
      return openRulesAi(() => {
        const box = document.getElementById("kbmExclude") as HTMLTextAreaElement | null;
        return box ? cleanExclude(box.value.split(/\r?\n/)) : settings.get().kb.exclude;
      });
    }
    const go = el.closest<HTMLElement>("[data-kgo]")?.dataset.kgo;
    if (go) {
      const r = kbRows().find((x) => x.id === go);
      if (r?.source_tab_id && r.source_node_id) {
        closeKbManager();
        void hooks.goto(r.source_tab_id, r.source_node_id);
      }
      return;
    }
    const open = el.closest<HTMLElement>("[data-kopen]")?.dataset.kopen;
    if (open) return void api.kb.openFile(open).catch((err: Error) => toast(err.message));
    const g = el.closest<HTMLElement>(".kbm-g");
    if (g?.dataset.g) {
      const key = g.dataset.g;
      if (el.closest("[data-gpick]")) {
        const on = (el as HTMLInputElement).checked;
        for (const r of visible()) if (groupOf(r).key === key) on ? picked.add(r.id) : picked.delete(r.id);
      } else collapsed.has(key) ? collapsed.delete(key) : collapsed.add(key);
      return render();
    }
    const row = el.closest<HTMLElement>(".kbm-row[data-id]");
    const id = row?.dataset.id;
    if (!row || !id) return;
    picked.has(id) ? picked.delete(id) : picked.add(id);
    row.classList.toggle("sel", picked.has(id));
    const box = row.querySelector<HTMLInputElement>(".tmg-chk input");
    if (box) box.checked = picked.has(id);
    renderPicked();
  });
  // 對話框裡打字時不觸發畫布快捷鍵
  $("kbmDlg").addEventListener("keydown", (e) => {
    if (e.key !== "Escape") e.stopPropagation();
  });
  $("kbmDlg").addEventListener("pointerdown", (e) => {
    if (e.target === $("kbmDlg")) closeKbManager();
  });
}

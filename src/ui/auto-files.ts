/**
 * 「🗃 自動整理檔案」：選一批檔案或一個資料夾，照選的拆解方式（modes.ts）一個一個整理成節點，直接建立，最後給報告。
 * 設定 → 進度 → 報告；可以馬上開始，或排到某個時間（今天一次、每天），時間到了、程式開著就開始（見 organize/config.ts）。
 * 讀檔、切段、頁碼出處沿用文件分析（doc/read、doc/pipeline、doc/build）；建立的都是新分頁，不動既有的分頁。
 */
import { version as appVersion } from "../../package.json";
import { activeConfig, aiReady, cancel, chatJson, hasVision, isAborted } from "../ai/client";
import { parallelLimit } from "../ai/config";
import * as api from "../data/api";
import type { ExportFile, PickedFile } from "../data/types";
import { buildImportFile, groupRadius, mergeImportFiles, toContent } from "../doc/build";
import type { NewContent } from "../doc/chat-graph";
import { UserError } from "../doc/errors";
import { MODES, type ModeId, STRENGTHS, type Strength, modeOf, nodesFor } from "../doc/modes";
import { analyze } from "../doc/pipeline";
import { readDocument, scannedToImages, withPictures } from "../doc/read";
import { t } from "../i18n";
import { type OrgJob, type OrgPrefs, type OrgScope, isDue, markDone, nextRun, stampOf } from "../organize/config";
import { settings } from "../state/settings";
import { aiCtx, fatal } from "./doc-import";
import { $ } from "./dom";
import { notReadyHtml, notReadyText } from "./ai-ready";
import { toast } from "./toast";

export interface AutoFilesHooks {
  /** 寫入前：把目前分頁還沒存的修改存好 */
  before(): Promise<void>;
  /** 寫入後：重新讀取分頁清單（不切換分頁） */
  after(): Promise<void>;
  /** 目前顯示的分頁（建立新分頁後切回來） */
  currentTab(): string | null;
  /** 切到這個分頁 */
  goto(tabId: string): Promise<void>;
  /** 目前分頁鎖定中（不能加入） */
  tabLocked(): boolean;
  /** 目前分頁的名稱 */
  tabName(): string;
  /** 加到目前分頁（一個復原點） */
  addContent(c: NewContent, what: string): Promise<void>;
  /** 目前分頁裡放得下半徑 r 一群的空位 */
  freeCenter(r: number): { x: number; y: number };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** 排程多久檢查一次 */
const TICK = 30_000;

type Status = "ok" | "fail" | "skip";
interface FileResult {
  file: PickedFile;
  status: Status;
  msg: string;
  nodes: number;
}
interface Report {
  results: FileResult[];
  tabs: { id: string; name: string }[];
  prefs: OrgPrefs;
  secs: number;
  stopped: boolean;
  /** 整批中止的原因（例如 AI 服務連不上） */
  fatal: string;
  job: boolean;
}

let hooks: AutoFilesHooks;
let stage: "setup" | "run" | "report" = "setup";
/** 設定頁目前選的範圍與檔案（代號只在這次開著程式時有效） */
let scope: OrgScope | null = null;
let files: PickedFile[] = [];
let scanNote = "";
let excludeText = "";
let when: "now" | "once" | "daily" = "now";
let whenTime = "23:00";
/** 執行中 */
let run: { total: number; i: number; name: string; step: string; pct: number; log: string[]; stopping: boolean; t0: number } | null = null;
let report: Report | null = null;
const live = new Set<string>();

const prefs = () => settings.get().organize.prefs;
const setPrefs = (p: Partial<OrgPrefs>) => settings.set({ organize: { ...settings.get().organize, prefs: { ...prefs(), ...p } } });

export const autoFilesOpen = () => $("afDlg").classList.contains("show");
export const autoFilesRunning = () => !!run;

export function openAutoFiles(): void {
  $("afDlg").classList.add("show");
  if (!run && !report) stage = "setup";
  render();
}

/** 關閉視窗；執行中照樣在背景繼續（再打開看得到進度） */
export function closeAutoFiles(): void {
  $("afDlg").classList.remove("show");
  if (run) toast(t("af.background"));
}

// ---- 畫面 ----

function render() {
  if (stage === "run" && run) return renderRun();
  if (stage === "report" && report) return renderReport();
  stage = "setup";
  renderSetup();
}

const radio = (name: string, value: string, on: boolean, label: string, desc = "", off = false) =>
  `<label class="af-opt${on ? " on" : ""}${off ? " off" : ""}"><input type="radio" name="${name}" value="${value}"${on ? " checked" : ""}${off ? " disabled" : ""}><b>${label}</b>${desc ? `<small>${desc}</small>` : ""}</label>`;

const fmtTime = (ms: number) => new Date(ms).toLocaleString(undefined, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

function scopeText(s: OrgScope): string {
  return s.kind === "folder" ? t("af.scope.folder", { path: s.folder }) : t("af.scope.files", { n: s.paths.length });
}

function jobsHtml(): string {
  const jobs = settings.get().organize.jobs;
  if (!jobs.length) return "";
  const now = new Date();
  return (
    `<div class="af-sec"><div class="af-h">${t("af.jobs")}</div>` +
    jobs
      .map((j) => {
        const next = nextRun(j, now);
        const w = j.when.kind === "daily" ? t("af.when.dailyAt", { time: j.when.time }) : t("af.when.onceAt", { time: fmtTime(j.when.at) });
        return (
          `<div class="af-job"><span>${modeOf(j.mode).icon} <b>${esc(t(modeOf(j.mode).label))}</b> · ${esc(scopeText(j.scope))}<small>${esc(w)}${next ? " · " + t("af.next", { time: fmtTime(next) }) : ""}</small></span>` +
          `<button type="button" data-af-del="${j.id}" title="${t("af.job.del")}">✕</button></div>`
        );
      })
      .join("") +
    `</div>`
  );
}

function renderSetup() {
  const p = prefs();
  const base = settings.get().ai.maxNodes;
  const done = settings.get().organize.done;
  const unchanged = files.filter((f) => done[f.path] === stampOf(f)).length;
  const list = files.slice(0, 6).map((f) => `<li>${esc(f.name)}</li>`).join("") + (files.length > 6 ? `<li class="af-more">${t("af.more", { n: files.length - 6 })}</li>` : "");
  const online = settings.get().ai.active === "online";
  // 新增至目前分頁：鎖定中、排程時不能選
  const curWhy = hooks.tabLocked() ? t("af.out.current.locked") : when !== "now" ? t("af.out.current.sched") : "";
  const out = p.output === "current" && curWhy ? "one" : p.output;
  let h = jobsHtml();
  h +=
    `<div class="af-sec"><div class="af-h">${t("af.s.scope")}</div>` +
    `<div class="af-row"><button type="button" data-af="pickFiles">📄 ${t("af.pickFiles")}</button><button type="button" data-af="pickFolder">📁 ${t("af.pickFolder")}</button></div>` +
    (scope ? `<div class="af-picked">${esc(scopeText(scope))} · ${t("af.count", { n: files.length })}${scanNote ? ` <small>${esc(scanNote)}</small>` : ""}<ul>${list}</ul></div>` : `<div class="imp-note">${t("af.scope.none")}</div>`) +
    (scope?.kind === "folder"
      ? `<label class="af-field"><span>${t("af.exclude")}</span><textarea id="afExclude" rows="2" spellcheck="false" placeholder="${t("af.exclude.ph")}">${esc(excludeText)}</textarea></label>`
      : "") +
    `<label class="af-check"><input type="checkbox" data-af-pref="onlyNew"${p.onlyNew ? " checked" : ""}><span>${t("af.onlyNew")}${p.onlyNew && unchanged ? t("af.onlyNew.n", { n: unchanged }) : ""}</span></label>` +
    `</div>`;
  h += `<div class="af-sec"><div class="af-h">${t("af.s.mode")}</div><div class="af-opts">${MODES.map((m) => radio("afMode", m.id, m.id === p.mode, `${m.icon} ${esc(t(m.label))}`, esc(t(m.desc)))).join("")}</div></div>`;
  h +=
    `<div class="af-sec"><div class="af-h">${t("af.s.strength")}</div><div class="af-opts af-3">` +
    (Object.keys(STRENGTHS) as Strength[]).map((s) => radio("afStrength", s, s === p.strength, t(`af.st.${s}` as const), t("af.st.n", { n: nodesFor(base, s) }))).join("") +
    `</div></div>`;
  h +=
    `<div class="af-sec"><div class="af-h">${t("af.s.output")}</div><div class="af-opts af-3">` +
    radio("afOut", "one", out === "one", t("af.out.one"), t("af.out.one.desc")) +
    radio("afOut", "each", out === "each", t("af.out.each"), t("af.out.each.desc")) +
    radio("afOut", "current", out === "current", t("af.out.current"), esc(curWhy || t("af.out.current.desc", { name: hooks.tabName() })), !!curWhy) +
    `</div></div>`;
  h +=
    `<div class="af-sec"><div class="af-h">${t("af.s.when")}</div><div class="af-opts af-3">` +
    radio("afWhen", "now", when === "now", t("af.when.now")) +
    radio("afWhen", "once", when === "once", t("af.when.once")) +
    radio("afWhen", "daily", when === "daily", t("af.when.daily")) +
    `</div>` +
    (when !== "now" ? `<label class="af-field af-time"><span>${t("af.when.time")}</span><input type="time" id="afTime" value="${whenTime}"></label><div class="imp-note">${t(when === "daily" ? "af.when.daily.note" : "af.when.once.note")}</div>` : "") +
    `</div>`;
  h += `<div class="imp-note">${t("af.note")}</div>` + (online ? `<div class="imp-warn">${t("af.online")}</div>` : "") + (aiReady() ? "" : notReadyHtml());
  $("afBody").innerHTML = h;
  const ok = !!scope && files.length > 0 && aiReady();
  $("afFoot").innerHTML =
    `<span class="sp"></span><button type="button" data-af="cancel">${t("common.cancel")}</button>` +
    `<button type="button" class="primary" data-af="start"${ok ? "" : " disabled"}>${when === "now" ? t("af.start") : t("af.schedule")}</button>`;
}

function renderRun() {
  const r = run!;
  const sec = Math.round((performance.now() - r.t0) / 1000);
  $("afBody").innerHTML =
    `<div class="imp-step">${t("af.run.file", { i: Math.min(r.i + 1, r.total), n: r.total, name: esc(r.name) })}</div>` +
    `<div class="imp-prog"><i style="width:${Math.round(((r.i + r.pct) / Math.max(1, r.total)) * 100)}%"></i></div>` +
    `<div class="imp-note">${esc(r.step)} · ${t("af.run.secs", { s: sec })}${r.stopping ? " · " + t("af.run.stopping") : ""}</div>` +
    `<div class="af-log">${r.log.slice(-10).map((l) => `<div>${esc(l)}</div>`).join("")}</div>`;
  $("afFoot").innerHTML = `<span class="sp"></span><button type="button" data-af="stop"${r.stopping ? " disabled" : ""}>${t("common.stop")}</button>`;
}

function renderReport() {
  const r = report!;
  const n = (s: Status) => r.results.filter((x) => x.status === s).length;
  const icon = { ok: "✓", fail: "✘", skip: "–" } as const;
  let h =
    `<div class="imp-step">${t(r.stopped ? (n("ok") ? "af.rep.stopped" : "af.rep.stoppedNone") : "af.rep.done", { ok: n("ok"), fail: n("fail"), skip: n("skip"), s: r.secs })}</div>` +
    (r.fatal ? `<div class="imp-err">${esc(r.fatal)}</div>` : "");
  if (r.tabs.length)
    h += `<div class="af-sec"><div class="af-h">${t("af.rep.tabs")}</div>${r.tabs.map((tb) => `<div class="af-job"><span>${esc(tb.name)}</span><button type="button" data-af-go="${tb.id}">${t("af.rep.go")}</button></div>`).join("")}</div>`;
  h +=
    `<div class="af-sec"><div class="af-h">${t("af.rep.files")}</div>` +
    r.results.map((x) => `<div class="af-res af-${x.status}"><i>${icon[x.status]}</i><span>${esc(x.file.name)}</span><small>${esc(x.msg)}</small></div>`).join("") +
    `</div>`;
  $("afBody").innerHTML = h;
  const failed = n("fail");
  $("afFoot").innerHTML =
    `<button type="button" data-af="new">${t("af.rep.new")}</button><span class="sp"></span>` +
    (failed ? `<button type="button" data-af="retry">${t("af.rep.retry", { n: failed })}</button>` : "") +
    `<button type="button" class="primary" data-af="close">${t("common.close")}</button>`;
}

// ---- 選範圍 ----

async function pickFiles() {
  const got = await api.kb.pickFiles(undefined, true);
  if (!got.length) return;
  scope = { kind: "files", paths: got.map((f) => f.path) };
  files = got;
  scanNote = "";
  render();
}

async function pickFolder() {
  const got = await api.kb.pickFolder(undefined, true);
  if (!got) return;
  scope = { kind: "folder", folder: got.folder, exclude: [] };
  excludeText = "";
  await rescan();
}

const excludes = () =>
  excludeText
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);

/** 依排除規則重新掃描資料夾 */
async function rescan() {
  if (scope?.kind !== "folder") return;
  try {
    const got = await api.organize.scan(scope.folder, excludes());
    files = got.files;
    scanNote = [got.unsupported ? t("af.unsupported", { n: got.unsupported }) : "", got.more ? t("af.tooMany") : ""].filter(Boolean).join(" ");
  } catch (e) {
    files = [];
    scanNote = (e as Error).message;
  }
  render();
}

// ---- 執行 ----

function step(text: string, pct?: number) {
  if (!run) return;
  run.step = text;
  if (pct != null) run.pct = pct;
  if (autoFilesOpen() && stage === "run") renderRun();
}

function log(text: string) {
  run?.log.push(text);
}

/** 整理一批檔案（設定頁按開始、排程時間到了、重試失敗的） */
async function runBatch(list: PickedFile[], p: OrgPrefs, job = false): Promise<void> {
  if (run) return;
  if (!aiReady()) return toast(notReadyText());
  const mode = modeOf(p.mode);
  run = { total: list.length, i: 0, name: "", step: "", pct: 0, log: [], stopping: false, t0: performance.now() };
  stage = "run";
  if (autoFilesOpen()) render();
  const results: FileResult[] = [];
  const tabs: Report["tabs"] = [];
  const built: { file: PickedFile; ef: ExportFile; nodes: number }[] = [];
  let fatalMsg = "";
  const s = settings.get().ai;
  const maxNodes = nodesFor(s.maxNodes, p.strength);
  const view = { w: window.innerWidth, h: window.innerHeight };
  const vision = await hasVision().catch(() => false);
  const done = settings.get().organize.done;
  /** 建立新分頁後切回原本顯示的分頁（不打斷使用者） */
  const write = async (ef: ExportFile) => {
    const cur = hooks.currentTab();
    await hooks.before();
    const rep = await api.transfer.apply(ef, "append");
    // 匯入時分頁會換新的 id，並設成目前分頁：先記下新 id，再切回原本的分頁
    const made = await api.tabs.active();
    if (cur) await api.tabs.setActive(cur);
    await hooks.after();
    if (made) tabs.push({ id: made, name: ef.tabs[0].name });
    return rep;
  };
  // 新增至目前分頁：記下是哪個分頁；中途切到別的分頁（或鎖上）時，剩下的改成放進一個新分頁
  const target = p.output === "current" ? hooks.currentTab() : null;
  const intoCurrent = async (ef: ExportFile, f: PickedFile) => {
    if (!target || hooks.currentTab() !== target || hooks.tabLocked()) return false;
    await hooks.addContent(toContent(ef, target, hooks.freeCenter(groupRadius(ef))), t("af.hist", { name: f.name }));
    return true;
  };
  const record = (fs: PickedFile[]) => settings.set({ organize: { ...settings.get().organize, done: markDone(settings.get().organize.done, fs) } });
  try {
    for (const [i, f] of list.entries()) {
      if (run.stopping || fatalMsg) break;
      run.i = i;
      run.name = f.name;
      run.pct = 0;
      if (p.onlyNew && done[f.path] === stampOf(f)) {
        results.push({ file: f, status: "skip", msg: t("af.skip.same"), nodes: 0 });
        continue;
      }
      step(t("doc.reading"), 0.02);
      try {
        const bytes = await api.docs.read(f.token);
        let src = await readDocument(f.name, bytes, (x) => step(x, 0.05));
        if (src.kind === "text" && src.scanned) {
          if (!vision) throw new UserError(t("af.fail.scanned"));
          src = await scannedToImages(src, (x) => step(x, 0.08), log, { cap: s.scanPages, tip: t("doc.scanSlow.tipSet") });
        } else if (src.kind === "text" && src.pictures?.length) {
          // 以圖片為主的頁：支援看圖時一起分析，不支援時只讀文字
          if (vision) src = await withPictures(src, (x) => step(x, 0.08), log, { cap: s.scanPages, tip: t("doc.scanSlow.tipSet") });
          else log(t("doc.pictures.noVision", { n: src.pictures.length }));
        }
        if (src.kind === "images" && !vision) throw new UserError(t("af.fail.image"));
        const analysis = await analyze(src, {
          fileName: f.name,
          maxNodes,
          ctx: aiCtx(),
          mode: p.mode,
          step,
          log,
          aborted: () => !!run?.stopping,
          parallel: parallelLimit(s),
          async ask(messages) {
            const id = crypto.randomUUID();
            live.add(id);
            try {
              return await chatJson(messages, { requestId: id, feature: "doc" });
            } catch (e) {
              const msg = (e as Error).message;
              // 使用者按停止時，取消中的請求回「已中止」：那是停止，不是 AI 服務出問題
              if (run?.stopping || isAborted(e)) throw e;
              if (fatal(msg)) {
                fatalMsg = msg;
                throw new UserError(msg);
              }
              throw e;
            } finally {
              live.delete(id);
            }
          },
        });
        const ef = buildImportFile(analysis, {
          keep: analysis.concepts.map((_, k) => k),
          titles: {},
          file: { path: f.path, name: f.name, size: f.size, mime: src.mime, pageCount: src.pageCount },
          model: activeConfig().model,
          now: Date.now(),
          newId: () => crypto.randomUUID(),
          view,
          appVersion,
          layout: mode.layout,
        });
        const nodes = ef.nodes.length;
        let moved = false;
        if (p.output === "each") {
          await write(ef);
          record([f]);
        } else if (p.output === "current" && (await intoCurrent(ef, f))) record([f]);
        else {
          moved = p.output === "current";
          built.push({ file: f, ef, nodes });
        }
        results.push({ file: f, status: "ok", msg: t("af.ok", { n: nodes }) + (moved ? " · " + t("af.moved") : "") + (analysis.warns.length ? " · " + analysis.warns[0] : ""), nodes });
        log(t("af.log.ok", { name: f.name, n: nodes }));
      } catch (e) {
        if (isAborted(e) || run.stopping) {
          results.push({ file: f, status: "skip", msg: t("af.skip.stopped"), nodes: 0 });
          break;
        }
        const msg = (e as Error).message || t("doc.failed");
        results.push({ file: f, status: "fail", msg, nodes: 0 });
        log(t("af.log.fail", { name: f.name, err: msg }));
      }
    }
    // 全部進同一個新分頁：整理完的合在一起寫入（中途停止的也保留已整理好的）
    if (built.length) {
      const name = t("af.tabName", { name: tabLabel(list) });
      const merged = mergeImportFiles(
        built.map((b) => b.ef),
        name,
        view,
      );
      if (merged) {
        await write(merged);
        record(built.map((b) => b.file));
      }
    }
  } catch (e) {
    fatalMsg ||= (e as Error).message;
  } finally {
    // 沒處理到的（停止、整批中止）列為略過
    for (const f of list.slice(results.length)) results.push({ file: f, status: "skip", msg: t(fatalMsg ? "af.skip.fatal" : "af.skip.stopped"), nodes: 0 });
    report = { results, tabs, prefs: p, secs: Math.round((performance.now() - run.t0) / 1000), stopped: run.stopping, fatal: fatalMsg, job };
    run = null;
    stage = "report";
    if (autoFilesOpen()) render();
    else {
      const n = (st: Status) => results.filter((x) => x.status === st).length;
      toast(t("af.toast.done", { ok: n("ok"), fail: n("fail"), skip: n("skip") }));
    }
  }
}

/** 新分頁的名稱：資料夾名稱，或第一個檔名（多個時加「等 N 個」） */
function tabLabel(list: PickedFile[]): string {
  if (scope?.kind === "folder" && list.length > 1) return scope.folder.split(/[\\/]/).filter(Boolean).pop() ?? "";
  const first = list[0]?.name.replace(/\.[^.]+$/, "") ?? "";
  return list.length > 1 ? t("af.tabName.many", { name: first, n: list.length }) : first;
}

function stop() {
  if (!run) return;
  run.stopping = true;
  for (const r of live) void cancel(r);
  render();
}

/** 設定頁的開始：馬上開始，或存成排好的工作 */
async function start() {
  if (!scope || !files.length) return;
  if (scope.kind === "folder") {
    scope = { ...scope, exclude: excludes() };
    await rescan();
    if (!files.length) return;
  }
  const p = prefs();
  if (when === "now") return void runBatch(files, p);
  const at = (() => {
    const [h, m] = whenTime.split(":").map(Number);
    const d = new Date();
    d.setHours(h, m, 0, 0);
    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
    return d.getTime();
  })();
  const job: OrgJob = { ...p, id: crypto.randomUUID(), scope, when: when === "daily" ? { kind: "daily", time: whenTime } : { kind: "once", at }, lastRun: 0 };
  // 每天的工作：今天的時間已經過了（at 已經排到明天）就從明天開始，不要一存就馬上跑
  if (job.when.kind === "daily" && new Date(at).toDateString() !== new Date().toDateString()) job.lastRun = Date.now();
  settings.set({ organize: { ...settings.get().organize, jobs: [...settings.get().organize.jobs, job] } });
  toast(t("af.scheduled", { time: fmtTime(nextRun(job, new Date()) ?? at) }));
  render();
}

/** 排程：時間到了的工作，一次跑一個（程式要開著；AI 沒設定好時等下一次檢查） */
async function tick() {
  if (run || !aiReady()) return;
  const now = new Date();
  const org = settings.get().organize;
  const job = org.jobs.find((j) => isDue(j, now));
  if (!job) return;
  // 先記下開始時間（只跑一次的直接移除），避免重複開始
  settings.set({
    organize: { ...org, jobs: job.when.kind === "once" ? org.jobs.filter((j) => j.id !== job.id) : org.jobs.map((j) => (j.id === job.id ? { ...j, lastRun: now.getTime() } : j)) },
  });
  try {
    const list = job.scope.kind === "folder" ? (await api.organize.scan(job.scope.folder, job.scope.exclude)).files : await api.organize.files(job.scope.paths);
    if (!list.length) return toast(t("af.job.empty"));
    toast(t("af.job.start", { n: list.length }));
    scope = job.scope;
    await runBatch(list, job, true);
  } catch (e) {
    toast(t("af.job.fail", { err: (e as Error).message }));
  }
}

export function initAutoFiles(h: AutoFilesHooks): void {
  hooks = h;
  // 開發測試用（scripts/dev 用 DevTools 操作，跳過系統的選資料夾視窗）；正式版不會有
  if (import.meta.env.DEV)
    (window as unknown as { __afPick: (folder: string) => Promise<void> }).__afPick = async (folder) => {
      scope = { kind: "folder", folder, exclude: [] };
      excludeText = "";
      await rescan();
    };
  $("afClose").addEventListener("click", closeAutoFiles);
  // 支援格式的小視窗
  $("afHelp").addEventListener("click", () => {
    const pop = $("afHelpPop");
    if (!pop.classList.contains("show")) pop.innerHTML = `<h4>${t("af.help.title")}<button type="button" data-af="helpClose">✕</button></h4>${t("af.help.body")}`;
    pop.classList.toggle("show");
  });
  $("afHelpPop").addEventListener("click", (e) => {
    if ((e.target as Element).closest("[data-af=helpClose]")) $("afHelpPop").classList.remove("show");
  });
  $("afBody").addEventListener("pointerdown", () => $("afHelpPop").classList.remove("show"));
  const click = (e: Event) => {
    const el = e.target as Element;
    const a = el.closest<HTMLElement>("[data-af]")?.dataset.af;
    const del = el.closest<HTMLElement>("[data-af-del]")?.dataset.afDel;
    const go = el.closest<HTMLElement>("[data-af-go]")?.dataset.afGo;
    if (del) {
      settings.set({ organize: { ...settings.get().organize, jobs: settings.get().organize.jobs.filter((j) => j.id !== del) } });
      return render();
    }
    if (go) {
      closeAutoFiles();
      return void hooks.goto(go);
    }
    if (a === "helpClose") return $("afHelpPop").classList.remove("show");
    if (a === "cancel" || a === "close") closeAutoFiles();
    else if (a === "pickFiles") void pickFiles().catch((err) => toast((err as Error).message));
    else if (a === "pickFolder") void pickFolder().catch((err) => toast((err as Error).message));
    else if (a === "start") void start();
    else if (a === "stop") stop();
    else if (a === "new") {
      report = null;
      stage = "setup";
      render();
    } else if (a === "retry" && report) {
      const failed = report.results.filter((x) => x.status === "fail").map((x) => x.file);
      void runBatch(failed, { ...report.prefs, onlyNew: false });
    }
  };
  $("afBody").addEventListener("click", click);
  $("afFoot").addEventListener("click", click);
  $("afBody").addEventListener("change", (e) => {
    const el = e.target as HTMLInputElement;
    if (el.name === "afMode") setPrefs({ mode: el.value as ModeId });
    else if (el.name === "afStrength") setPrefs({ strength: el.value as Strength });
    else if (el.name === "afOut") setPrefs({ output: el.value === "each" || el.value === "current" ? el.value : "one" });
    else if (el.name === "afWhen") when = el.value === "once" || el.value === "daily" ? el.value : "now";
    else if (el.dataset.afPref === "onlyNew") setPrefs({ onlyNew: el.checked });
    else if (el.id === "afTime") whenTime = el.value || whenTime;
    else if (el.id === "afExclude") {
      excludeText = el.value;
      return void rescan();
    } else return;
    const top = $("afBody").scrollTop;
    render();
    $("afBody").scrollTop = top;
  });
  $("afDlg").addEventListener("keydown", (e) => {
    if (e.key !== "Escape") e.stopPropagation();
  });
  // 執行中每秒更新經過時間
  setInterval(() => {
    if (run && autoFilesOpen() && stage === "run") renderRun();
  }, 1000);
  setInterval(() => void tick(), TICK);
}

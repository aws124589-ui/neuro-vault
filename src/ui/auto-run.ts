/**
 * AI 自動處理的對話框：設定 → 執行進度 → 最終報告。每個流程各自一個畫面（演化資料、線索推理、補齊簡短內文），
 * 從「更多」選單的「AI 自動處理」一節或分頁右鍵選單分別打開；都要先授權這個分頁。
 * - 設定：選流程、調參數（有進階參數的流程分成「基本設定／進階設定」兩頁，兩頁的參數都會生效）；顯示授權狀態（沒授權不能開始）；建議先「複製成新分頁」備份
 * - 執行：整次一個復原點（graph-editor.beginBatch）；可以停止；換了分頁或分頁被鎖上就自動停止
 * - 報告：用了多久、新增與補了哪些節點、失敗幾次；可以一次復原整次的變更
 * 流程登記在 src/auto/flows.ts；授權在 src/auto/authorize.ts。
 */
import { type Flow, type FlowHooks, type RunResult, FLOWS, clampParams, flowById } from "../auto/flows";
import { isAuthorized, setAuthorized } from "../auto/authorize";
import { paramInputs, readInputs, saveParams, savedParams } from "./flow-params";
import { aiReady, cancel } from "../ai/client";
import { parallelLimit } from "../ai/config";
import { settings } from "../state/settings";
import { t } from "../i18n";
import { ask } from "./dialog";
import { $ } from "./dom";
import { notReadyHtml } from "./ai-ready";
import { toast } from "./toast";

export interface AutoUiHooks extends FlowHooks {
  tabId(): string | null;
  tabName(): string;
  /** 加密的分頁（不能複製） */
  tabProtected(): boolean;
  /** 鎖定中（還沒解鎖）：不能執行，執行中被鎖上就停止 */
  tabLocked(): boolean;
  beginBatch(what: string): () => void;
  undoIfLatest(what: string): Promise<boolean>;
  /** 複製目前分頁，回傳新分頁的名稱 */
  duplicate(): Promise<string>;
  nodeInfo(id: string): { label: string; title: string; color: string } | null;
  goto(id: string): void;
  /** 在圖上亮出線索鏈 */
  highlight(ids: string[], why: string[]): void;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

let hooks: AutoUiHooks;
let flow: Flow = FLOWS[0];
let params: Record<string, number> = {};
let backup = true;
/** 各流程目前看的是不是「進階設定」頁（這次開程式期間記得）；兩頁的參數都會生效 */
const advanced: Record<string, boolean> = {};
const isAdv = (f: Flow) => !!f.modes && !!advanced[f.id];
/** 進階參數勾了幾項 */
const advOn = (f: Flow) => f.params.filter((p) => p.advanced && params[p.id]).length;
/** 執行中的狀態 */
let run: {
  tabId: string;
  stop: boolean;
  /** 送出過的 AI 請求（併發時同時有好幾個；停止時全部取消） */
  reqs: Set<string>;
  start: number;
  done: number;
  total: number;
  text: string;
  timer: number;
} | null = null;
/** 按了「開始」、還在授權或備份（run 還沒建立）：這段期間再按不會開始第二次（否則停止只停得到後開始的那一次） */
let starting = false;
/** 上一次執行的報告 */
let report: { flow: Flow; result: RunResult; ms: number; stopped: boolean; backup: string | null; hist: string; undone: boolean } | null = null;

export const autoOpen = () => $("autoDlg").classList.contains("show");
export const autoRunning = () => !!run;

/** 打開某個流程的設定頁（「更多」選單、分頁右鍵選單、自訂按鈕、AI 助手都從這裡進來） */
export function openAuto(flowId: string): void {
  if (run) return void $("autoDlg").classList.add("show");
  if (!hooks.tabId()) return;
  if (hooks.tabLocked()) return toast(t("doc.locked"));
  const next = flowById(flowId) ?? FLOWS[0];
  // 參數從「設定 → AI 功能管理」記住的那組開始
  if (next !== flow || !flow.params.every((p) => p.id in params)) params = savedParams(next);
  // 和設定共用的值（增強補齊的強度）用設定裡最新的
  params = clampParams(next, { ...params, ...sharedValues(next) });
  flow = next;
  report = null;
  $("autoDlg").classList.add("show");
  render();
}

/** 和設定共用的參數目前的值 */
function sharedValues(f: Flow): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of f.params) if (p.shared === "boost") out[p.id] = settings.get().boost;
  return out;
}

/** 關閉（執行中不能關，要先停止） */
export function closeAuto(): boolean {
  if (run || starting) return false;
  $("autoDlg").classList.remove("show");
  return true;
}

function render() {
  // 執行中縮到右下角、背景不變暗，看得到圖在長
  $("autoDlg").classList.toggle("running", !!run);
  const f = report?.flow ?? flow;
  $("autoTitle").textContent = `${f.icon} ${t(f.label)} · ${hooks.tabName()}`;
  if (run) return renderRun();
  if (report) return renderReport();
  renderSetup();
}

// ---- 設定 ----
function renderSetup() {
  const id = hooks.tabId();
  const authed = isAuthorized(id);
  const why = flow.check(hooks);
  const ready = aiReady();
  const adv = isAdv(flow);
  // 兩頁各放各的參數（不重複）；進階頁的標籤上顯示勾了幾項
  const on = advOn(flow);
  const modes = flow.modes
    ? `<div class="cim-tabs auto-modes" role="tablist">${[false, true]
        .map(
          (a) =>
            `<button type="button" role="tab" data-mode="${a ? 1 : 0}" aria-selected="${a === adv}"${a === adv ? ' class="on"' : ""}>${esc(t(a ? flow.modes!.advanced : flow.modes!.basic))}` +
            (a ? `<i class="auto-cnt"${on ? "" : " hidden"} title="${esc(t("auto.adv.on", { n: on }))}">${on}</i>` : "") +
            `</button>`,
        )
        .join("")}</div>`
    : "";
  const inputs = paramInputs(
    flow.params.filter((p) => !p.advanced === !adv),
    params,
  );
  const auth = authed
    ? `<div class="auto-auth ok">✓ ${t("auto.authed")} <button type="button" class="auto-link" data-act="revoke">${t("auto.revoke")}</button></div>`
    : `<div class="auto-auth guide"><b>🤖 ${t("auto.guide")}</b><div>${t("auto.notAuthed")}</div><button type="button" data-act="authorize">🤖 ${t("auto.authorize")}</button></div>`;
  const prot = hooks.tabProtected();
  const bk =
    `<label class="auto-backup${prot ? " off" : ""}"><input type="checkbox" id="autoBackup"${backup && !prot ? " checked" : ""}${prot ? " disabled" : ""}> ` +
    `${t("auto.backup")}</label>` +
    `<div class="auto-note">${t(prot ? "auto.backup.prot" : "auto.backup.hint")}</div>`;
  // 授權的區塊固定放在最上面（授權前後位置不變）
  $("autoBody").innerHTML =
    modes +
    auth +
    `<div class="auto-desc">${esc(t(adv ? flow.modes!.desc : flow.desc))}</div>` +
    `<div class="auto-params">${inputs}</div>` +
    // 備份是整次執行的設定，只放在基本設定頁（進階設定頁不重複）
    (adv ? "" : bk) +
    (why ? `<div class="imp-warn">${esc(t(why.key, why.vars))}</div>` : "") +
    (ready ? "" : notReadyHtml());
  $("autoFoot").innerHTML =
    `<span class="sp"></span><button type="button" data-act="cancel">${t("common.cancel")}</button>` +
    `<button type="button" class="primary" data-act="start"${!why && ready ? "" : " disabled"}>${authed ? t("auto.start") : `🤖 ${t("auto.authStart")}`}</button>`;
}

/** 授權目前分頁（先說明並確認）；回傳是否授權了 */
async function authorize(): Promise<boolean> {
  const id = hooks.tabId();
  if (!id) return false;
  const ok = await ask({ title: t("auto.authorize"), msg: t("auto.authorize.msg", { name: hooks.tabName() }), ok: t("auto.authorize.ok") });
  if (!ok) return false;
  setAuthorized(id, true);
  render();
  return true;
}

// ---- 執行 ----
async function start() {
  if (starting) return;
  starting = true;
  try {
    await begin();
  } finally {
    starting = false;
  }
}

async function begin() {
  const tabId = hooks.tabId();
  if (!tabId || run || hooks.tabLocked()) return;
  // 還沒授權：先引導授權（說明並確認），授權後直接開始
  const cur = readParams();
  // 在進階設定頁時畫面上沒有備份的勾選框，用基本設定頁上次的選擇
  const bk = document.querySelector<HTMLInputElement>("#autoBackup")?.checked ?? backup;
  if (!isAuthorized(tabId) && !(await authorize())) return;
  // 畫面上只有目前這一頁的參數；另一頁的設定保留著
  params = clampParams(flow, { ...params, ...cur });
  // 記住這次的參數（下次打開、設定頁都用這組；增強補齊的強度也一起存）
  saveParams(flow, params);
  backup = bk;
  let made: string | null = null;
  if (backup && !hooks.tabProtected()) {
    try {
      made = await hooks.duplicate();
    } catch (e) {
      return toast((e as Error).message);
    }
  }
  const time = new Date().toLocaleTimeString();
  const hist = t("auto.hist", { flow: t(flow.label), time });
  const result: RunResult = { added: [], filled: [], links: 0, failed: 0, lines: [] };
  const r = { tabId, stop: false, reqs: new Set<string>(), start: Date.now(), done: 0, total: 0, text: "", timer: 0 };
  run = r;
  r.timer = window.setInterval(() => autoOpen() && renderRun(), 1000);
  render();
  const end = hooks.beginBatch(hist);
  const stopped = () => r.stop || hooks.tabId() !== r.tabId || hooks.tabLocked();
  try {
    await flow.run(
      {
        hooks,
        stopped,
        request: () => {
          const id = crypto.randomUUID();
          r.reqs.add(id);
          return id;
        },
        parallel: parallelLimit(settings.get().ai),
        progress: (done, total, text) => {
          Object.assign(r, { done, total, text });
          if (autoOpen()) renderRun();
        },
        result,
      },
      params,
    );
  } catch (e) {
    toast((e as Error).message);
  } finally {
    end();
    clearInterval(r.timer);
    run = null;
  }
  report = { flow, result, ms: Date.now() - r.start, stopped: stopped(), backup: made, hist, undone: false };
  $("autoDlg").classList.add("show");
  render();
}

function stop() {
  if (!run) return;
  run.stop = true;
  for (const id of run.reqs) void cancel(id);
  renderRun();
}

const clock = (ms: number) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

function renderRun() {
  if (!run) return;
  const pct = run.total ? Math.round((run.done / run.total) * 100) : 0;
  $("autoBody").innerHTML =
    `<div class="auto-desc">${flow.icon} ${esc(t(flow.label))}</div>` +
    `<div class="imp-prog${run.total ? "" : " busy"}"><i style="width:${pct}%"></i></div>` +
    `<div class="auto-step">${run.total ? esc(t("auto.step", { i: Math.min(run.done + 1, run.total), n: run.total, name: run.text })) : t("auto.preparing")}</div>` +
    `<div class="auto-note">${t("auto.elapsed", { t: clock(Date.now() - run.start) })} · ${t(run.stop ? "auto.stopping" : "auto.running")}</div>`;
  $("autoFoot").innerHTML = `<span class="sp"></span><button type="button" data-act="stop"${run.stop ? " disabled" : ""}>${t("common.stop")}</button>`;
}

// ---- 報告 ----
function chip(id: string) {
  const n = hooks.nodeInfo(id);
  return n ? `<a class="nref" data-goto="${id}" style="--c:${n.color}" title="${esc(n.label)}">${esc(n.title || n.label)}</a>` : "";
}

function renderReport() {
  if (!report) return;
  const { result: r } = report;
  const line = (k: Parameters<typeof t>[0], n: number) => (n ? `<li>${t(k, { n })}</li>` : "");
  const changed = r.added.length + r.filled.length + r.links;
  $("autoBody").innerHTML =
    `<div class="auto-desc">${report.flow.icon} ${esc(t(report.flow.label))} · ${t(report.stopped ? "auto.r.stopped" : "auto.r.done")} · ${t("auto.elapsed", { t: clock(report.ms) })}</div>` +
    (changed
      ? `<ul class="auto-sum">${line("auto.r.added", r.added.length)}${line("auto.r.links", r.links)}${line("auto.r.filled", r.filled.length)}</ul>`
      : `<div class="auto-note">${t("auto.r.nothing")}</div>`) +
    (r.lines.length ? `<ul class="auto-lines">${r.lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : "") +
    (r.chains?.length
      ? `<div class="auto-chains">${r.chains.map((c, i) => `<button type="button" class="auto-chain" data-chain="${i}" title="${t("auto.r.chain.title")}">${esc(c.label)}</button>`).join("")}</div>`
      : "") +
    (r.failed ? `<div class="imp-warn">${t("auto.r.failed", { n: r.failed })}</div>` : "") +
    ((r.added.length || r.filled.length) && !r.chains?.length ? `<div class="auto-chips">${[...new Set([...r.added, ...r.filled])].map(chip).join("")}</div>` : "") +
    (report.backup ? `<div class="auto-note">${t("auto.r.backup", { name: report.backup })}</div>` : "") +
    (changed && !report.undone ? `<div class="auto-note">${t("auto.r.undoHint")}</div>` : "") +
    (report.undone ? `<div class="auto-note">${t("auto.r.undone")}</div>` : "");
  $("autoFoot").innerHTML =
    (changed && !report.undone ? `<button type="button" data-act="undo">${t("auto.r.undo")}</button>` : "") +
    `<span class="sp"></span><button type="button" class="primary" data-act="close">${t("common.close")}</button>`;
}

async function undo() {
  if (!report) return;
  if (await hooks.undoIfLatest(report.hist)) {
    report.undone = true;
    renderReport();
  } else toast(t("auto.r.undoGone"));
}

const readParams = () => readInputs($("autoBody"));

export function initAuto(h: AutoUiHooks): void {
  hooks = h;
  $("autoBody").addEventListener("click", (e) => {
    const el = e.target as Element;
    const g = el.closest<HTMLElement>("[data-goto]")?.dataset.goto;
    if (g) return hooks.goto(g);
    const ch = el.closest<HTMLElement>("[data-chain]")?.dataset.chain;
    const chain = ch != null ? report?.result.chains?.[Number(ch)] : undefined;
    if (chain) {
      // 關掉對話框才看得到圖；亮出的線索鏈按 Esc 收起
      closeAuto();
      hooks.highlight(chain.ids, chain.why);
      return hooks.goto(chain.ids[1]);
    }
    const mode = el.closest<HTMLElement>("[data-mode]")?.dataset.mode;
    if (mode != null) {
      params = clampParams(flow, { ...params, ...readParams() });
      advanced[flow.id] = mode === "1";
      return renderSetup();
    }
    const act = el.closest<HTMLElement>("[data-act]")?.dataset.act;
    if (act === "authorize") void authorize();
    else if (act === "revoke") {
      const id = hooks.tabId();
      if (id) setAuthorized(id, false);
      renderSetup();
    }
  });
  $("autoBody").addEventListener("change", (e) => {
    const el = e.target as HTMLInputElement;
    if (el.dataset.param) {
      params = clampParams(flow, { ...params, ...readParams() });
      const cnt = $("autoBody").querySelector<HTMLElement>(".auto-cnt");
      if (cnt) {
        const on = advOn(flow);
        cnt.textContent = String(on);
        cnt.title = t("auto.adv.on", { n: on });
        cnt.hidden = !on;
      }
    }
    if (el.id === "autoBackup") backup = el.checked;
  });
  $("autoFoot").addEventListener("click", (e) => {
    const act = (e.target as Element).closest<HTMLElement>("[data-act]")?.dataset.act;
    if (act === "cancel" || act === "close") closeAuto();
    else if (act === "start") void start();
    else if (act === "stop") stop();
    else if (act === "undo") void undo();
  });
}

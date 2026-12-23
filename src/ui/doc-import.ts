/**
 * 「📄 文件分析」視窗：選檔（或拖進視窗）→ 分析進度 → 預覽（勾選、改標題）→ 建立新分頁。
 */
import { parallelLimit } from "../ai/config";
import { version as appVersion } from "../../package.json";
import { activeConfig, activeLabel, aiReady, cancel, chatJson, hasVision } from "../ai/client";
import { locLabel } from "../core/locator";
import * as api from "../data/api";
import type { PickedFile } from "../data/types";
import { buildImportFile } from "../doc/build";
import { UserError } from "../doc/errors";
import { type Analysis, analyze } from "../doc/pipeline";
import { parsePageRange, readDocument, scannedToImages, withPictures } from "../doc/read";
import { settings } from "../state/settings";
import { $ } from "./dom";
import { notReadyHtml } from "./ai-ready";
import { toast } from "./toast";
import { t as tr } from "../i18n";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

type State = "pick" | "run" | "error" | "preview";

let state: State = "pick";
let busy = false;
let aborted = false;
/** 還在跑的 AI 請求（併發時同時有好幾個；停止時全部取消） */
const running = new Set<string>();
let picked: PickedFile | null = null;
/** 頁數範圍（使用者填的文字；關掉視窗或建立後清空） */
let rangeText = "";
let result: { analysis: Analysis; mime: string; pageCount: number | null } | null = null;
let hooks: { before(): Promise<void>; after(): Promise<void>; locked(): boolean };

export function docImportOpen(): boolean {
  return $("docDlg").classList.contains("show");
}

export function openDocImport(): void {
  if (hooks.locked()) return toast(tr("doc.locked"));
  $("docDlg").classList.add("show");
  if (!busy) {
    state = "pick";
    render();
  }
}

export function closeDocImport(): void {
  if (busy) abort();
  rangeText = "";
  $("docDlg").classList.remove("show");
}

function abort() {
  aborted = true;
  for (const id of running) void cancel(id);
}

/** 切段用的上下文長度：Ollama 用設定值，線上模型 32K，其他 8K */
export function aiCtx(): number {
  const s = settings.get().ai;
  return s.active === "online" ? 32768 : s[s.active].ctx;
}

/** AI 服務本身的問題（連不上、找不到模型…）：重試也沒用，直接中止整個分析。 */
export function fatal(msg: string): boolean {
  return /無法連線|找不到模型|找不到 AI 服務的這個位址|餘額不足|記憶體不足|API 金鑰|已中止|還沒有選擇|Can't connect|not found\. Choose|address wasn't found|out of balance|Not enough memory|API key|^Aborted$|No model is selected/.test(msg);
}

function render(extra?: { msg: string; tip?: string }) {
  const ok = $<HTMLButtonElement>("docOk");
  ok.style.display = state === "preview" ? "" : "none";
  $("docCancel").textContent = tr(state === "run" ? "doc.cancel.run" : state === "preview" ? "doc.cancel.preview" : "common.close");
  $("docTitle").textContent = picked && state !== "pick" ? tr("doc.titleFile", { name: picked.name }) : tr("doc.title");
  const body = $("docBody");
  if (state === "pick") {
    const ready = aiReady();
    body.innerHTML =
      `<div class="imp-drop" id="docDrop"><div class="imp-big">📄</div><div>${tr("doc.drop")}</div>` +
      "<small>txt · md · csv · json · html · docx · pptx · xlsx · pdf · png · jpg · webp</small></div>" +
      (ready
        ? `<div class="imp-note">${tr("doc.model", { label: esc(activeLabel()), n: settings.get().ai.maxNodes })}</div>`
        : notReadyHtml()) +
      `<label class="imp-range"><span>${tr("doc.range")}</span><input id="docRange" type="text" spellcheck="false" placeholder="${tr("doc.range.ph")}" value="${esc(rangeText)}"></label>` +
      `<div class="imp-note">${tr("doc.range.note")}</div>` +
      `<div class="imp-note">${tr("doc.limits")}</div>`;
  } else if (state === "run") {
    body.innerHTML = '<div class="imp-prog"><i id="docBar"></i></div><div id="docStep" class="imp-step"></div><div id="docLog" class="imp-log"></div>';
  } else if (state === "error") {
    body.innerHTML =
      `<div class="imp-err">✘ ${esc(extra?.msg ?? tr("doc.failed"))}</div>` +
      (extra?.tip ? `<div class="imp-note">${esc(extra.tip)}</div>` : "") +
      `<button type="button" class="imp-retry" id="docRetry">${tr("doc.retry")}</button>`;
  } else if (state === "preview" && result) {
    const a = result.analysis;
    body.innerHTML =
      `<div class="imp-sum"><b>${esc(a.title)}</b><p>${esc(a.summary || tr("doc.noSummary"))}</p></div>` +
      (a.warns.length ? `<div class="imp-warn">⚠ ${a.warns.map(esc).join("<br>⚠ ")}</div>` : "") +
      `<div class="imp-bar2"><span id="docCount"></span><button type="button" data-doc="all">${tr("doc.all")}</button><button type="button" data-doc="none">${tr("doc.none")}</button></div>` +
      '<div class="imp-list">' +
      a.concepts
        .map(
          (c, i) =>
            `<label class="imp-row"><input type="checkbox" data-i="${i}" checked>` +
            `<span class="imp-c"><input class="imp-t" data-i="${i}" value="${esc(c.title)}" maxlength="40">` +
            `<small>${esc(c.summary.slice(0, 90))}${c.summary.length > 90 ? "…" : ""}</small>` +
            `<em>${esc(c.locs.map((l) => locLabel({ ...l, loc_anchor: null }) || tr("doc.wholeText")).slice(0, 4).join(tr("common.listSep")))}${c.locs.length > 4 ? "…" : ""}</em></span></label>`,
        )
        .join("") +
      "</div>";
    updateCount();
  }
}

function kept(): number[] {
  return Array.from($("docBody").querySelectorAll<HTMLInputElement>(".imp-row input[type=checkbox]"))
    .filter((cb) => cb.checked)
    .map((cb) => Number(cb.dataset.i));
}

function updateCount() {
  if (!result) return;
  const keep = new Set(kept());
  const links = result.analysis.links.filter((l) => keep.has(l.a) && keep.has(l.b)).length;
  $("docCount").textContent = tr("doc.count", { nodes: keep.size + 1, links: links + keep.size });
  $<HTMLButtonElement>("docOk").disabled = !keep.size;
}

function step(text: string, pct?: number) {
  const s = document.getElementById("docStep");
  const b = document.getElementById("docBar");
  if (s) s.textContent = text;
  if (b && pct != null) b.style.width = `${Math.round(pct * 100)}%`;
}

function log(text: string, warn = false) {
  const l = document.getElementById("docLog");
  if (!l) return;
  const d = document.createElement("div");
  if (warn) d.className = "warn";
  d.textContent = text;
  l.appendChild(d);
  l.scrollTop = l.scrollHeight;
}

/** 分析選好的檔案。 */
export async function startDocImport(file: PickedFile): Promise<void> {
  if (busy) return toast(tr("doc.busy"));
  const range = parsePageRange(rangeText);
  if (range === "bad") return toast(tr("doc.range.bad"));
  picked = file;
  result = null;
  if (!aiReady()) {
    state = "error";
    return render({ msg: tr("doc.noAi"), tip: tr("doc.noAi.tip") });
  }
  busy = true;
  aborted = false;
  state = "run";
  render();
  const t0 = Date.now();
  const warns: string[] = [];
  try {
    step(tr("doc.reading"), 0.02);
    log(tr("doc.file", { name: file.name, kb: (file.size / 1024).toFixed(0) }));
    const bytes = await api.docs.read(file.token);
    if (range) log(/\.(pdf|pptx|xlsx)$/i.test(file.name) ? tr("doc.range.log", { r: rangeText.trim() }) : tr("doc.range.skip"));
    let src = await readDocument(file.name, bytes, (t) => step(t, 0.05), range);
    const vision = await hasVision().catch(() => false);
    if (src.kind === "text" && src.scanned) {
      log(tr("doc.scanned"), true);
      if (!vision) throw new UserError(tr("doc.scanned.err"), tr("doc.scanned.tip", { model: activeConfig().model }));
      src = await scannedToImages(
        src,
        (t) => step(t, 0.08),
        (w) => {
          warns.push(w);
          log(w, true);
        },
        { cap: settings.get().ai.scanPages, tip: tr("doc.scanSlow.tipRange") },
      );
    } else if (src.kind === "text" && src.pictures?.length) {
      // 有文字的 PDF 裡以圖片為主的頁：支援看圖時另外轉成圖片一起分析，不支援時只讀文字並註明
      if (vision) {
        log(tr("doc.pictures", { n: src.pictures.length }));
        src = await withPictures(src, (t) => step(t, 0.08), (w) => (warns.push(w), log(w, true)), { cap: settings.get().ai.scanPages, tip: tr("doc.scanSlow.tipRange") });
      } else {
        const w = tr("doc.pictures.noVision", { n: src.pictures.length });
        warns.push(w);
        log(w, true);
      }
    }
    if (src.kind === "images" && !vision) throw new UserError(tr("doc.image.err"), tr("doc.image.tip", { model: activeConfig().model }));
    const s = settings.get().ai;
    const ctx = aiCtx();
    const analysis = await analyze(src, {
      fileName: file.name,
      maxNodes: s.maxNodes,
      ctx,
      step,
      log,
      aborted: () => aborted,
      parallel: parallelLimit(s),
      async ask(messages) {
        const id = crypto.randomUUID();
        running.add(id);
        try {
          return await chatJson(messages, { requestId: id, feature: "doc" });
        } catch (e) {
          const msg = (e as Error).message;
          throw fatal(msg) ? new UserError(msg, tr("doc.fatal.tip")) : e;
        } finally {
          running.delete(id);
        }
      },
    });
    analysis.warns.unshift(...warns);
    log(tr("doc.done", { c: analysis.concepts.length, l: analysis.links.length, s: Math.round((Date.now() - t0) / 1000) }));
    result = { analysis, mime: src.mime, pageCount: src.pageCount };
    state = "preview";
    render();
  } catch (e) {
    const err = e as UserError;
    if (!docImportOpen() && aborted) return;
    state = "error";
    render({ msg: err.message || tr("doc.failed"), tip: err.tip || (err instanceof UserError ? "" : tr("doc.retry.tip")) });
  } finally {
    busy = false;
  }
}

async function build() {
  if (!result || !picked) return;
  const titles: Record<number, string> = {};
  $("docBody").querySelectorAll<HTMLInputElement>(".imp-t").forEach((inp) => (titles[Number(inp.dataset.i)] = inp.value));
  const panel = document.getElementById("panel");
  const panelW = panel && !panel.classList.contains("collapsed") ? panel.offsetWidth : 0;
  const file = buildImportFile(result.analysis, {
    keep: kept(),
    titles,
    file: { path: picked.path, name: picked.name, size: picked.size, mime: result.mime, pageCount: result.pageCount },
    model: activeConfig().model,
    now: Date.now(),
    newId: () => crypto.randomUUID(),
    view: { w: window.innerWidth - panelW, h: window.innerHeight },
    appVersion,
  });
  await hooks.before();
  const rep = await api.transfer.apply(file, "append");
  $("docDlg").classList.remove("show");
  state = "pick";
  result = null;
  rangeText = "";
  await hooks.after();
  toast(tr("doc.created", { name: file.tabs[0].name, nodes: rep.nodes, cites: rep.citations }));
}

export function initDocImport(h: typeof hooks): void {
  hooks = h;
  const pick = async () => {
    const f = await api.docs.pick();
    if (f) await startDocImport(f);
  };
  $("docBody").addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest("#docDrop") || t.closest("#docRetry")) return void pick().catch((err: Error) => toast(err.message));
    const b = t.closest<HTMLElement>("[data-doc]");
    if (b) {
      $("docBody").querySelectorAll<HTMLInputElement>(".imp-row input[type=checkbox]").forEach((cb) => (cb.checked = b.dataset.doc === "all"));
      updateCount();
    }
  });
  $("docBody").addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.id !== "docRange") return;
    rangeText = t.value;
    t.classList.toggle("bad", parsePageRange(rangeText) === "bad");
  });
  $("docBody").addEventListener("change", (e) => {
    if ((e.target as HTMLInputElement).type === "checkbox") updateCount();
  });
  $("docBody").addEventListener("keydown", (e) => e.stopPropagation());
  $("docCancel").addEventListener("click", closeDocImport);
  $("docClose").addEventListener("click", closeDocImport);
  $("docOk").addEventListener("click", () => void build().catch((err: Error) => toast(err.message)));
}

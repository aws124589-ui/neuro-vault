/**
 * AI 安裝引導：偵測這台電腦（顯示卡記憶體、Ollama／LM Studio、已經有的模型），依結果建議下一步。
 * 第一次啟動且還沒設定 AI 時自動打開一次；之後從「設定 → 環境」打開（不會因為跳過就找不到）。
 * - 已經有服務和模型 → 選一個直接用
 * - 有 Ollama 沒模型 → 依顯示卡記憶體推薦，使用者按了才下載（先寫明大小）
 * - Ollama 已安裝沒啟動 → 請使用者打開
 * - 沒有 Ollama → 說明安裝檔大小，打開官方下載頁
 * 任何時候都可以按「我是進階使用者，我自己設定」直接到 AI 設定。
 */
import { type PullProgress, type SetupProbe, cancel, isAborted, kbPull, listModels, setupProbe, textVariant } from "../ai/client";
import { toConfig } from "../ai/config";
import * as api from "../data/api";
import { t } from "../i18n";
import { settings } from "../state/settings";
import { $ } from "./dom";
import { toast } from "./toast";

/** 推薦的本機模型（Apache-2.0，Q4_K_M；下載白名單在 kb_commands.rs 的 PULLABLE） */
export const REC_MODEL = "qwen3.5:9b";
const REC_GB = 6.6;
/** 推薦本機模型的顯示卡記憶體門檻：8 GB 的卡回報約 8.0～8.6 GB（1024 進位），抓 7.5 GiB */
const MIN_VRAM = 7.5 * 1024 ** 3;
/** 推薦模型的上下文：Qwen3.5 的上下文幾乎不加記憶體，16K 在 8 GB 的卡也放得下（純文字版約 5.4 GB） */
const REC_CTX = 16384;

/** 嵌入模型（個人知識庫用）不能拿來對話 */
const isEmbed = (m: string) => /embed|bge-|nomic|e5-|gte-/i.test(m);

interface Found {
  probe: SetupProbe;
  /** null：服務沒有在執行 */
  ollama: string[] | null;
  lms: string[] | null;
}

let found: Found | null = null;
let busy = false;
let pulling: { id: string; p: PullProgress | null } | null = null;
let done = "";
let openAi: () => void = () => {};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const gb = (b: number) => (b / 1024 ** 3).toFixed(b >= 10 * 1024 ** 3 ? 0 : 1);

export function aiSetupOpen(): boolean {
  return $("asuDlg").classList.contains("show");
}

export function openAiSetup(): void {
  done = "";
  $("asuDlg").classList.add("show");
  void detect();
}

export function closeAiSetup(): void {
  if (pulling) void cancel(pulling.id);
  $("asuDlg").classList.remove("show");
  settings.set({ aiSetupSeen: true });
}

async function detect() {
  busy = true;
  found = null;
  render();
  const s = settings.get().ai;
  const models = (id: "ollama" | "lmstudio") =>
    listModels({ ...toConfig(s, id), model: "" })
      .then((l) => l.filter((m) => !isEmbed(m)))
      .catch(() => null);
  const [probe, ollama, lms] = await Promise.all([setupProbe().catch(() => ({ gpus: [], ollama_installed: false })), models("ollama"), models("lmstudio")]);
  found = { probe, ollama, lms };
  busy = false;
  render();
}

/** 最大的顯示卡記憶體（偵測不到時 0） */
const vram = () => Math.max(0, ...(found?.probe.gpus.map((g) => g.vram) ?? []));

function summary(f: Found): string {
  const g = [...f.probe.gpus].sort((a, b) => b.vram - a.vram)[0];
  const rows = [
    [t("asu.gpu"), g ? t("asu.gpu.v", { name: esc(g.name), gb: gb(g.vram) }) : t("asu.gpu.none")],
    ["Ollama", f.ollama ? t("asu.run", { n: f.ollama.length }) : f.probe.ollama_installed ? t("asu.installedOff") : t("asu.missing")],
    ["LM Studio", f.lms ? t("asu.run", { n: f.lms.length }) : t("asu.notFound")],
  ];
  return `<div class="asu-sum">${rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join("")}</div>`;
}

function body(f: Found): string {
  const low = vram() < MIN_VRAM;
  const lowNote = low ? `<div class="imp-warn">${t("asu.low", { gb: vram() ? gb(vram()) : "?" })}</div>` : "";
  const have = [...(f.ollama ?? []).map((m) => ["ollama", m]), ...(f.lms ?? []).map((m) => ["lmstudio", m])];
  // 已經有可以對話的模型：選一個直接用（推薦的模型排第一）
  if (have.length) {
    const rank = (m: string) => (m.startsWith(REC_MODEL) ? (m.endsWith("-text") ? 0 : 1) : 2);
    have.sort((a, b) => rank(a[1]) - rank(b[1]));
    const opts = have.map(([p, m]) => `<option value="${p}|${esc(m)}">${p === "ollama" ? "Ollama" : "LM Studio"} · ${esc(m)}</option>`).join("");
    return `<p>${t("asu.have")}</p><div class="asu-row"><select id="asuPick" class="cl-sel">${opts}</select><button type="button" class="primary" data-asu="use">${t("asu.use")}</button></div>` + (f.ollama && !f.ollama.some((m) => m.startsWith(REC_MODEL)) && !low ? `<p class="asu-alt">${t("asu.orRec", { model: REC_MODEL, gb: REC_GB })} <button type="button" data-asu="pull">${t("asu.pull")}</button></p>` : "");
  }
  if (f.ollama) {
    // Ollama 在執行但沒有對話模型：推薦下載
    if (pulling) {
      const p = pulling.p;
      const pct = p?.total ? Math.round((p.completed / p.total) * 100) : 0;
      return `<p>${t("asu.pulling", { model: REC_MODEL })}</p><div class="kb-bar"><i style="width:${pct}%"></i></div><small>${p?.total ? `${pct}% · ${gb(p.completed)} / ${gb(p.total)} GB` : esc(p?.status ?? "…")}</small><div class="asu-row"><button type="button" data-asu="stop">${t("common.stop")}</button></div>`;
    }
    return lowNote + `<p>${t(low ? "asu.recLow" : "asu.rec", { model: REC_MODEL, gb: REC_GB })}</p><div class="asu-row"><button type="button" class="${low ? "" : "primary"}" data-asu="pull">${t(low ? "asu.pullAnyway" : "asu.pull")}</button></div>`;
  }
  if (f.probe.ollama_installed) return `<p>${t("asu.start")}</p>`;
  // 沒有 Ollama：說明安裝檔大小，打開官方下載頁（下載與安裝由使用者自己做）
  return lowNote + `<p>${t("asu.install")}</p><div class="asu-row"><button type="button" class="${low ? "" : "primary"}" data-asu="site">${t("asu.site")}</button></div><p class="asu-alt">${t("asu.installAfter")}</p>`;
}

function render() {
  const head = done ? `<div class="asu-done">✓ ${esc(done)}</div>` : "";
  $("asuBody").innerHTML =
    `<p class="asu-intro">${t("asu.intro")}</p>` +
    head +
    (busy || !found ? `<p class="asu-wait">${t("asu.detecting")}</p>` : summary(found) + (done ? "" : body(found))) +
    (done ? "" : `<p class="asu-alt">${t("asu.other")} <button type="button" data-asu="online">${t("asu.online")}</button> <button type="button" data-asu="later">${t("asu.later")}</button></p>`);
  $("asuFoot").innerHTML =
    `<button type="button" data-asu="adv">${t("asu.adv")}</button><span class="sp"></span>` +
    `<button type="button" data-asu="again"${busy || pulling ? " disabled" : ""}>${t("asu.again")}</button>` +
    `<button type="button" class="${done ? "primary" : ""}" data-asu="close">${t("common.close")}</button>`;
}

/** 使用某個服務的某個模型 */
function use(provider: "ollama" | "lmstudio", model: string, ctx?: number) {
  const ai = settings.get().ai;
  settings.set({ ai: { ...ai, active: provider, [provider]: { ...ai[provider], model, ...(ctx ? { ctx } : {}) } } });
  done = t("asu.done", { model });
}

async function pullRec() {
  if (pulling) return;
  pulling = { id: `asu-pull-${Date.now()}`, p: null };
  render();
  try {
    await kbPull(
      REC_MODEL,
      (p) => {
        if (pulling) pulling.p = p;
        render();
      },
      pulling.id,
    );
    // 純文字版：Ollama 載入時會連看圖的部分一起載入，多佔約 1 GB 顯示卡記憶體；共用同一個檔案，不多佔硬碟
    let model = REC_MODEL;
    try {
      model = await textVariant({ ...toConfig(settings.get().ai, "ollama"), model: REC_MODEL });
    } catch {
      /* 建不出來就用原本的版本 */
    }
    use("ollama", model, REC_CTX);
  } catch (e) {
    if (!isAborted(e)) toast(t("asu.pull.e", { err: (e as Error).message }));
  } finally {
    pulling = null;
    await detect();
  }
}

export function initAiSetup(openAiSettings: () => void): void {
  openAi = openAiSettings;
  $("asuClose").addEventListener("click", closeAiSetup);
  $("asuDlg").addEventListener("click", (e) => {
    const a = (e.target as Element).closest<HTMLElement>("[data-asu]")?.dataset.asu;
    if (!a) return;
    if (a === "use") {
      const [p, ...m] = $<HTMLSelectElement>("asuPick").value.split("|");
      use(p as "ollama" | "lmstudio", m.join("|"));
      render();
    } else if (a === "pull") void pullRec();
    else if (a === "stop" && pulling) void cancel(pulling.id);
    else if (a === "site") void api.kb.openOllamaSite().catch((err: Error) => toast(err.message));
    else if (a === "again") void detect();
    else if (a === "adv" || a === "online") {
      closeAiSetup();
      openAi();
    } else if (a === "later" || a === "close") closeAiSetup();
  });
}

/** 啟動時：第一次使用、還沒設定 AI 就打開一次；已經設定好的直接記成看過 */
export function maybeOpenAiSetup(ready: boolean): void {
  if (settings.get().aiSetupSeen) return;
  if (ready) settings.set({ aiSetupSeen: true });
  else openAiSetup();
}

/**
 * 設定頁的「AI 模型」：選擇服務（Ollama／LM Studio／線上）、位址、模型、上下文長度、API 金鑰，並測試連線。
 */
import { chatJson, keys, listModels, type ServerInfo, serverInfo, textVariant } from "../ai/client";
import { toast } from "./toast";
import { CTX_CHOICES, OLLAMA_SERIAL_ARCHS, ONLINE_KEY, PARALLEL_N, PARALLEL_WARN, PROVIDERS, type ProviderId, providerName, toConfig } from "../ai/config";
import { settings } from "../state/settings";
import { $ } from "./dom";
import { t as tr } from "../i18n";
import { pt } from "../ai/prompts";
import { renderUsage, usageClick } from "./ai-usage";
import { openSettings } from "./settings-page";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

let models: string[] = [];
let keySaved = false;
let status = "";
let statusKind: "" | "ok" | "err" = "";
/** 本機服務那邊的狀態（模型架構；LM Studio 載入的上下文、平行數）；loading 是讀取中 */
let info: ServerInfo | null = null;
let infoLoading = false;
/** 併發數超過 LM Studio 的平行數，剛被調低（顯示一次說明） */
let capped = false;

/** 切到這一類時：重新讀取狀態並畫出內容 */
export async function showAiSettings(): Promise<void> {
  status = "";
  keySaved = await keys.exists(ONLINE_KEY).catch(() => false);
  render();
  void refreshModels();
}

function setStatus(text: string, kind: "" | "ok" | "err" = "") {
  status = text;
  statusKind = kind;
  const el = document.getElementById("aiStatus");
  if (el) {
    el.textContent = text;
    el.className = kind;
  }
}

async function refreshModels() {
  const s = settings.get().ai;
  // 關閉 AI：不去讀模型清單（不連到 AI 服務）
  if (settings.get().aiOff) {
    setStatus(tr("ai.off.notice"));
    return render();
  }
  setStatus(tr("aiset.loading"));
  try {
    models = await listModels({ ...toConfig(s), model: "" });
    setStatus(models.length ? tr("aiset.found", { n: models.length }) : tr("aiset.noModels"), models.length ? "ok" : "err");
  } catch (e) {
    models = [];
    setStatus(`✘ ${(e as Error).message}`, "err");
  }
  render();
  void detect();
}

/** 讀本機服務那邊的狀態（只讀，不會載入模型）；線上服務不讀 */
async function detect() {
  const s = settings.get().ai;
  const id = s.active;
  info = null;
  capped = false;
  if (id === "online" || !s[id].model) return;
  infoLoading = true;
  const r = await serverInfo(toConfig(s)).catch(() => null);
  // 等待期間換了服務或模型就不用了
  const now = settings.get().ai;
  if (now.active !== id || now[id].model !== s[id].model) return;
  infoLoading = false;
  info = r;
  // LM Studio：上下文照 LM Studio 載入的；併發數最多到 LM Studio 的平行數
  if (id === "lmstudio" && r?.loaded) {
    const p = now.lmstudio;
    const fix: { ctx?: number; parallelN?: number } = {};
    if (r.ctx != null && r.ctx !== p.ctx) fix.ctx = r.ctx;
    if (r.parallel != null && p.parallelN > r.parallel) {
      fix.parallelN = r.parallel;
      capped = true;
    }
    if (Object.keys(fix).length) patchProvider(fix);
  }
  render();
}

/** LM Studio 載入時的平行數（讀得到時是併發數的上限） */
const lmsMax = () => (settings.get().ai.active === "lmstudio" && info?.loaded && info.parallel != null ? info.parallel : null);

/**
 * 上下文：Ollama 每次請求都由 app 指定（可以選）；
 * LM Studio 是載入模型時決定的，這裡只顯示從 LM Studio 讀到的值，要改請到 LM Studio 重新載入。
 */
function ctxHtml(): string {
  const s = settings.get().ai;
  if (s.active === "ollama")
    return `<div class="ai-f"><span>${tr("aiset.ctx")}</span><select id="aiCtx">${CTX_CHOICES.map((c) => `<option value="${c}"${c === s.ollama.ctx ? " selected" : ""}>${c}${c === 8192 ? tr("aiset.recommended") : ""}</option>`).join("")}</select></div>` +
      `<div class="ai-note">${tr("aiset.ctx.ollama")}</div>` +
      // 模型帶看圖的部分：Ollama 載入時一起佔顯示卡記憶體（約 1 GB），可以改用共用同一個檔案的純文字版
      (info?.projector ? `<div class="ai-note">${tr("aiset.text.hint")} <button type="button" class="st-btn" data-text-variant>${tr("aiset.text.make")}</button></div>` : "");
  if (s.active !== "lmstudio") return "";
  const ctx = num(s.lmstudio.ctx);
  let html = `<div class="ai-f"><span>${tr("aiset.ctx")}</span><input id="aiCtxLocked" type="text" value="${ctx}" disabled></div>`;
  if (infoLoading) html += `<div class="ai-note">${tr("aiset.srv.loading")}</div>`;
  else if (info?.loaded) html += `<div class="ai-note">${tr("aiset.srv.lms", { ctx, par: info.parallel ?? "?" })}</div>`;
  else if (info?.loaded === false) html += `<div class="ai-warn">${tr("aiset.srv.lmsIdle", { ctx })}</div>`;
  else if (s.lmstudio.model) html += `<div class="ai-warn">${tr("aiset.srv.lmsNone", { ctx })}</div>`;
  return html;
}

/** 併發和服務那邊對不上時的提醒：LM Studio 的平行數、Ollama 只能一次一個的架構 */
function parNoteHtml(): string {
  const s = settings.get().ai;
  const o = s[s.active];
  if (!info) return "";
  if (s.active === "ollama" && o.parallel && info.arch && OLLAMA_SERIAL_ARCHS.includes(info.arch))
    return `<div class="ai-warn">${tr("aiset.srv.serial", { arch: info.arch })}</div>`;
  const max = lmsMax();
  if (max != null) {
    if (o.parallel && capped) return `<div class="ai-note">${tr("aiset.srv.parCapped", { max })}</div>`;
    if (!o.parallel && max > 1) return `<div class="ai-note">${tr("aiset.srv.parOff", { par: max })}</div>`;
  }
  return "";
}

/** 各服務的連線教學（說明 Q&A 的條目）：服務按鈕旁的「?」打開目前選的那一家 */
const GUIDE: Record<ProviderId, string> = { ollama: "ai.use.ollama", lmstudio: "ai.use.lmstudio", online: "ai.use.online" };
/** vLLM、llama.cpp 等其他本機伺服器（借用 LM Studio 欄位） */
const GUIDE_SERVER = "ai.use.server";

function render() {
  const s = settings.get().ai;
  const p = s[s.active];
  const online = s.active === "online";
  const opts = [...new Set([...models, p.model].filter(Boolean))];
  const off = settings.get().aiOff;
  $("aiBody").innerHTML =
    // 關閉 AI 的開關在最上面；開著時下面的設定變淡（還是可以先改好）
    `<label class="sm-row ai-off-row"><span><b>${tr("aiset.off")}</b><small>${tr("aiset.off.desc")}</small></span><input type="checkbox" id="aiOffChk"${off ? " checked" : ""}><i class="sw"></i></label>` +
    `<div class="ai-rest${off ? " ai-dim" : ""}">` +
    '<div class="ai-providers">' +
    PROVIDERS
      .map((id) => `<button type="button" class="ai-prov${id === s.active ? " on" : ""}" data-prov="${id}">${providerName(id)}</button>`)
      .join("") +
    `<button type="button" class="th-help ai-guide" data-guide="${GUIDE[s.active]}" title="${tr("aiset.guide", { name: providerName(s.active) })}">?</button>` +
    "</div>" +
    (online
      ? `<div class="ai-warn">${tr("aiset.onlineWarn")}</div>`
      : `<div class="ai-note">${tr("aiset.localNote")} <button type="button" class="ai-link" data-guide="${GUIDE_SERVER}">${tr("aiset.guide.server")}</button></div>`) +
    `<label class="ai-f"><span>${tr("aiset.url")}</span><input id="aiUrl" type="text" spellcheck="false" value="${esc(p.url)}"></label>` +
    `<div class="ai-f"><span>${tr("aiset.model")}</span><select id="aiModel"><option value="">${tr("aiset.pick")}</option>${opts
      .map((m) => `<option${m === p.model ? " selected" : ""}>${esc(m)}</option>`)
      .join("")}</select><button type="button" id="aiRefresh" title="${tr("aiset.refresh")}">↻</button></div>` +
    `<label class="ai-f"><span></span><input id="aiModelText" type="text" spellcheck="false" placeholder="${tr("aiset.modelText.ph")}" value="${esc(p.model)}"></label>` +
    ctxHtml() +
    (online
      ? `<div class="ai-f"><span>${tr("aiset.key")}</span><input id="aiKey" type="password" autocomplete="off" placeholder="${tr(keySaved ? "aiset.key.savedPh" : "aiset.key.ph")}">` +
        `<button type="button" id="aiKeySave">${tr("aiset.key.save")}</button>${keySaved ? `<button type="button" id="aiKeyDel">${tr("aiset.key.del")}</button>` : ""}</div>` +
        `<div class="ai-note">${tr("aiset.key.note")}</div>`
      : "") +
    // 測試連線緊接在連線設定（位址、模型、金鑰）下面
    `<div class="ai-act"><button type="button" id="aiTest">${tr("aiset.test")}</button></div>` +
    `<div id="aiStatus" class="${statusKind}">${esc(status)}</div>` +
    '<div class="ai-sep"></div>' +
    limitsHtml() +
    // 各功能的設定（自動建議連結、文件分析…）在「AI 功能管理」
    `<div class="ai-note">${tr("aiset.moved")} <button type="button" class="ai-link" data-goto-sec="aifeat">${tr("set.sec.aifeat")}</button></div>` +
    '<div class="ai-sep"></div><div id="aiUsage"></div></div>';
  // 用量跟著選的服務分開算（Ollama、LM Studio、線上服務）
  void renderUsage($("aiUsage"), s.active);
}

const num = (n: number) => n.toLocaleString("en-US");
/** 輸入框的數字：可以有千分位逗號；不是整數時回傳 null */
const parseNum = (v: string) => {
  const n = Number(v.replace(/[,\s]/g, ""));
  return Number.isSafeInteger(n) ? n : null;
};

/** 目前的服務：併發（只用在 PARALLEL_FEATURES 的功能）；線上服務另外有 RPM／TPM 節流（所有線上請求） */
function limitsHtml(): string {
  const s = settings.get().ai;
  const o = s[s.active];
  const online = s.active === "online";
  const warn = PARALLEL_WARN[s.active];
  // 說明文字三種服務各自一份（各服務能同時處理幾個，設定的地方都不同）
  const desc = { online: "aiset.par.desc", ollama: "aiset.par.descOllama", lmstudio: "aiset.par.descLms" } as const;
  const unit = { online: "aiset.parN.unit", ollama: "aiset.parN.unitOllama", lmstudio: "aiset.parN.unitLms" } as const;
  const max = lmsMax();
  const unitText = max != null ? tr("aiset.parN.unitLmsMax", { max }) : tr(unit[s.active]);
  // 讀得到 LM Studio 的平行數時，數量不會超過它（LM Studio 已經載入，不用再提醒記憶體）
  const showWarn = o.parallel && o.parallelN > warn && max == null;
  const field = (id: string, label: string, value: string, unit: string, off = false) =>
    `<label class="ai-f"><span>${label}</span><input id="${id}" type="text" inputmode="numeric" value="${value}"${off ? " disabled" : ""}><small class="ai-unit">${unit}</small></label>`;
  return (
    `<label class="sm-row"><span><b>${tr("aiset.par")}</b><small>${tr(desc[s.active])}</small></span><input type="checkbox" id="aiPar"${o.parallel ? " checked" : ""}><i class="sw"></i></label>` +
    field("aiParN", tr("aiset.parN"), String(o.parallelN), unitText, !o.parallel) +
    `<div id="aiParWarn" class="ai-warn"${showWarn ? "" : " hidden"}>${tr(online ? "aiset.parN.warn" : "aiset.parN.warnLocal", { n: warn })}</div>` +
    parNoteHtml() +
    (online
      ? field("aiRpm", "RPM", num(s.online.rpm), tr("aiset.rpm.unit")) + field("aiTpm", "TPM", num(s.online.tpm), tr("aiset.tpm.unit")) + `<div class="ai-note">${tr("aiset.limits.note")}</div>`
      : "") +
    '<div class="ai-sep"></div>'
  );
}

function patch(p: Partial<ReturnType<typeof settings.get>["ai"]>) {
  settings.set({ ai: { ...settings.get().ai, ...p } });
}

function patchProvider(p: Partial<{ url: string; model: string; ctx: number; parallel: boolean; parallelN: number }>) {
  const s = settings.get().ai;
  patch({ [s.active]: { ...s[s.active], ...p } } as Partial<typeof s>);
}

async function test() {
  setStatus(tr("aiset.testing"));
  const t0 = performance.now();
  try {
    const r = await chatJson<{ ok?: unknown }>([
      { role: "system", content: pt("test.system") },
      { role: "user", content: pt("test.user") },
    ], { usage: "test" });
    const sec = ((performance.now() - t0) / 1000).toFixed(1);
    setStatus(r && r.ok === true ? tr("aiset.testOk", { s: sec }) : tr("aiset.testOdd", { r: JSON.stringify(r).slice(0, 80) }), r && r.ok === true ? "ok" : "err");
  } catch (e) {
    setStatus(`✘ ${(e as Error).message}`, "err");
  }
}

export function initAiSettings(): void {
  $("aiBody").addEventListener("keydown", (e) => e.stopPropagation());
  $("aiBody").addEventListener("click", async (e) => {
    const t = e.target as HTMLElement;
    if (usageClick(t)) return;
    const guide = t.closest<HTMLElement>("[data-guide]")?.dataset.guide;
    if (guide) return openSettings("help", guide);
    if (t.closest("[data-goto-sec]")) return openSettings("aifeat");
    const tv = t.closest<HTMLButtonElement>("[data-text-variant]");
    if (tv) {
      tv.disabled = true;
      try {
        const model = await textVariant(toConfig(settings.get().ai, "ollama"));
        patch({ ollama: { ...settings.get().ai.ollama, model } });
        toast(tr("aiset.text.done", { model }));
        await refreshModels();
      } catch (err) {
        toast((err as Error).message);
        tv.disabled = false;
      }
      return;
    }
    const prov = t.closest<HTMLElement>("[data-prov]")?.dataset.prov as ProviderId | undefined;
    if (prov) {
      patch({ active: prov });
      models = [];
      info = null;
      capped = false;
      render();
      return void refreshModels();
    }
    if (t.id === "aiRefresh") return void refreshModels();
    if (t.id === "aiTest") {
      void detect();
      return void test();
    }
    if (t.id === "aiKeySave") {
      const v = $<HTMLInputElement>("aiKey").value;
      try {
        await keys.set(ONLINE_KEY, v);
        keySaved = true;
        setStatus(tr("aiset.keySaved"), "ok");
        render();
        void refreshModels();
      } catch (err) {
        setStatus(`✘ ${(err as Error).message}`, "err");
      }
    }
    if (t.id === "aiKeyDel") {
      await keys.remove(ONLINE_KEY);
      keySaved = false;
      setStatus(tr("aiset.keyDeleted"));
      render();
    }
  });
  // 併發數一邊輸入一邊提醒
  $("aiBody").addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.id === "aiParN") $("aiParWarn").hidden = lmsMax() != null || (parseNum(t.value) ?? 0) <= PARALLEL_WARN[settings.get().ai.active];
  });
  $("aiBody").addEventListener("change", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.id === "aiOffChk") {
      settings.set({ aiOff: t.checked });
      toast(tr(t.checked ? "ai.off.now" : "ai.off.back"));
      if (t.checked) {
        setStatus(tr("ai.off.notice"));
        render();
      } else void refreshModels();
    } else if (t.id === "aiUrl") {
      patchProvider({ url: t.value.trim() });
      void refreshModels();
    } else if (t.id === "aiModel" && t.value) {
      patchProvider({ model: t.value });
      render();
      void detect();
    } else if (t.id === "aiModelText") {
      patchProvider({ model: t.value.trim() });
      render();
      void detect();
    } else if (t.id === "aiCtx") patchProvider({ ctx: Number(t.value) });
    else if (t.id === "aiPar") {
      patchProvider({ parallel: t.checked });
      render();
    } else if (t.id === "aiParN") {
      const s = settings.get().ai;
      const n = parseNum(t.value);
      const max = lmsMax();
      let v = n != null && n >= PARALLEL_N.min ? n : s[s.active].parallelN;
      capped = max != null && v > max;
      if (capped) v = max!;
      patchProvider({ parallelN: v });
      render();
    } else if (t.id === "aiRpm" || t.id === "aiTpm") {
      const key = t.id === "aiRpm" ? "rpm" : "tpm";
      const n = parseNum(t.value);
      const v = n != null && n >= 0 ? n : settings.get().ai.online[key];
      patch({ online: { ...settings.get().ai.online, [key]: v } });
      t.value = num(v);
    }
  });
}

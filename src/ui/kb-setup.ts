/**
 * 個人知識庫的嵌入模型引導：偵測 Ollama／LM Studio 有哪些嵌入模型、內容以哪種語言為主，依結果建議下一步，
 * 選好或下載完直接開始建立索引。第一次打開「啟用個人知識庫」且還沒選嵌入模型時自動打開；之後在「開始使用」的「設定引導」打開。
 * - 已經有嵌入模型 → 選一個直接用
 * - 有 Ollama 沒嵌入模型 → 依內容語言推薦 bge-m3 或 nomic-embed-text，使用者按了才下載（先寫明大小）
 * - Ollama 已安裝沒啟動 → 請使用者打開
 * - 沒有 Ollama → 打開官方下載頁
 * 任何時候都可以按「我是進階使用者，我自己設定」關掉，回到設定頁自己選。
 */
import { type PullProgress, cancel, isAborted, kbPull, listModels, setupProbe } from "../ai/client";
import { toConfig } from "../ai/config";
import { PULL_SIZE, SUGGESTED_EMBED, contentLang, looksLikeEmbed, recommendedEmbed } from "../ai/kb-config";
import * as api from "../data/api";
import { lang, t } from "../i18n";
import { settings } from "../state/settings";
import { $ } from "./dom";
import { kbIndexAll, kbRows } from "./kb";
import { toast } from "./toast";

interface Found {
  installed: boolean;
  /** null：服務沒有在執行 */
  ollama: string[] | null;
  lms: string[] | null;
}

let found: Found | null = null;
let busy = false;
let pulling: { id: string; model: string; p: PullProgress | null } | null = null;
let done = "";
let pick = "";
/** 關掉時通知設定頁重新讀模型清單 */
let onClose: () => void = () => {};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const gb = (b: number) => (b / 1024 ** 3).toFixed(1);

export function kbSetupOpen(): boolean {
  return $("kbsDlg").classList.contains("show");
}

export function openKbSetup(after: () => void = () => {}): void {
  onClose = after;
  done = "";
  $("kbsDlg").classList.add("show");
  void detect();
}

export function closeKbSetup(): void {
  if (pulling) void cancel(pulling.id);
  $("kbsDlg").classList.remove("show");
  onClose();
}

async function detect() {
  busy = true;
  found = null;
  render();
  const ai = settings.get().ai;
  const models = (id: "ollama" | "lmstudio") =>
    listModels({ ...toConfig(ai, id), model: "" })
      .then((l) => l.filter(looksLikeEmbed))
      .catch(() => null);
  const [probe, ollama, lms] = await Promise.all([setupProbe().catch(() => ({ gpus: [], ollama_installed: false })), models("ollama"), models("lmstudio")]);
  found = { installed: probe.ollama_installed, ollama, lms };
  busy = false;
  render();
}

const content = () => contentLang(kbRows().map((r) => r.title));
const rec = () => recommendedEmbed(lang(), kbRows().map((r) => r.title));

function summary(f: Found): string {
  const c = content();
  const rows = [
    ["Ollama", f.ollama ? t("kbs.run", { n: f.ollama.length }) : f.installed ? t("asu.installedOff") : t("asu.missing")],
    ["LM Studio", f.lms ? t("kbs.run", { n: f.lms.length }) : t("asu.notFound")],
    [t("kbs.lang"), c === "zh" ? t("kbs.lang.zh") : c === "en" ? t("kbs.lang.en") : t("kbs.lang.none")],
  ];
  return `<div class="asu-sum">${rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join("")}</div>`;
}

/** 兩個可以一鍵下載的嵌入模型，推薦的排第一 */
function choices(): string {
  const r = rec();
  const list = [r, ...SUGGESTED_EMBED.filter((m) => m !== r)];
  if (!list.includes(pick)) pick = r;
  return list
    .map(
      (m) =>
        `<label class="kbs-opt"><input type="radio" name="kbsPick" value="${m}"${m === pick ? " checked" : ""}><span><b>${m}</b>${m === r ? ` <em>${t("kbs.recTag")}</em>` : ""}<small>${t(`kbs.m.${m as "bge-m3" | "nomic-embed-text"}`, { size: PULL_SIZE[m] ?? "" })}</small></span></label>`,
    )
    .join("");
}

function body(f: Found): string {
  if (pulling) {
    const p = pulling.p;
    const pct = p?.total ? Math.round((p.completed / p.total) * 100) : 0;
    return `<p>${t("kbs.pulling", { model: pulling.model })}</p><div class="kb-bar"><i style="width:${pct}%"></i></div><small>${p?.total ? `${pct}% · ${gb(p.completed)} / ${gb(p.total)} GB` : esc(p?.status ?? "…")}</small><div class="asu-row"><button type="button" data-kbs="stop">${t("common.stop")}</button></div>`;
  }
  const have = [...(f.ollama ?? []).map((m) => ["ollama", m]), ...(f.lms ?? []).map((m) => ["lmstudio", m])];
  // 已經有嵌入模型：選一個直接用（推薦的排第一）
  if (have.length) {
    const r = rec();
    have.sort((a, b) => Number(!a[1].startsWith(r)) - Number(!b[1].startsWith(r)));
    const opts = have.map(([p, m]) => `<option value="${p}|${esc(m)}">${p === "ollama" ? "Ollama" : "LM Studio"} · ${esc(m)}</option>`).join("");
    const more = f.ollama && !f.ollama.some((m) => m.startsWith(r)) ? `<p class="asu-alt">${t("kbs.orRec", { model: r, size: PULL_SIZE[r] ?? "" })} <button type="button" data-kbs="pullRec">${t("asu.pull")}</button></p>` : "";
    return `<p>${t("kbs.have")}</p><div class="asu-row"><select id="kbsPick" class="cl-sel">${opts}</select><button type="button" class="primary" data-kbs="use">${t("asu.use")}</button></div>` + more;
  }
  if (f.ollama) return `<p>${t("kbs.rec")}</p>${choices()}<div class="asu-row"><button type="button" class="primary" data-kbs="pull">${t("asu.pull")}</button></div>`;
  if (f.lms) return `<p>${t("kb.guide.lmstudio")}</p>`;
  if (f.installed) return `<p>${t("asu.start")}</p>`;
  return `<p>${t("kbs.install")}</p><div class="asu-row"><button type="button" class="primary" data-kbs="site">${t("asu.site")}</button></div>`;
}

function render() {
  if (!found && !busy) return;
  const head = done ? `<div class="asu-done">✓ ${esc(done)}</div>` : "";
  $("kbsBody").innerHTML =
    `<p class="asu-intro">${t("kbs.intro")}</p>` +
    head +
    (busy || !found ? `<p class="asu-wait">${t("asu.detecting")}</p>` : summary(found) + (done ? "" : body(found))) +
    (done ? "" : `<p class="asu-alt">${t("kbs.other")} <button type="button" data-kbs="online">${t("asu.online")}</button></p>`);
  $("kbsFoot").innerHTML =
    `<button type="button" data-kbs="adv">${t("asu.adv")}</button><span class="sp"></span>` +
    `<button type="button" data-kbs="again"${busy || pulling ? " disabled" : ""}>${t("asu.again")}</button>` +
    `<button type="button" class="${done ? "primary" : ""}" data-kbs="close">${t("common.close")}</button>`;
}

/** 選用嵌入模型；換了模型時舊的向量不能用，重新建立，否則只補還沒有索引的段落 */
function use(provider: "ollama" | "lmstudio", model: string) {
  const kb = settings.get().kb;
  const changed = !!kb.model && (kb.model !== model || kb.provider !== provider);
  settings.set({ kb: { ...kb, provider, model } });
  const pending = kbRows().reduce((a, r) => a + r.chunks - r.indexed, 0);
  if (changed || pending > 0) void kbIndexAll(false, changed);
  done = pending > 0 || changed ? t("kbs.done.index", { model }) : t("kbs.done", { model });
}

async function pull(model: string) {
  if (pulling) return;
  pulling = { id: `kbs-pull-${Date.now()}`, model, p: null };
  render();
  try {
    await kbPull(
      model,
      (p) => {
        if (pulling) pulling.p = p;
        render();
      },
      pulling.id,
    );
    const list = await listModels({ ...toConfig(settings.get().ai, "ollama"), model: "" }).catch(() => [] as string[]);
    use("ollama", list.find((m) => m === model || m.startsWith(model + ":")) ?? model);
  } catch (e) {
    if (!isAborted(e)) toast(t("kb.guide.pull.e", { err: (e as Error).message }));
  } finally {
    pulling = null;
    await detect();
  }
}

export function initKbSetup(): void {
  $("kbsClose").addEventListener("click", closeKbSetup);
  $("kbsDlg").addEventListener("change", (e) => {
    const el = e.target as HTMLInputElement;
    if (el.name === "kbsPick") pick = el.value;
  });
  $("kbsDlg").addEventListener("click", (e) => {
    const a = (e.target as Element).closest<HTMLElement>("[data-kbs]")?.dataset.kbs;
    if (!a) return;
    if (a === "use") {
      const [p, ...m] = $<HTMLSelectElement>("kbsPick").value.split("|");
      use(p as "ollama" | "lmstudio", m.join("|"));
      render();
    } else if (a === "pull") void pull(pick || rec());
    else if (a === "pullRec") void pull(rec());
    else if (a === "stop" && pulling) void cancel(pulling.id);
    else if (a === "site") void api.kb.openOllamaSite().catch((err: Error) => toast(err.message));
    else if (a === "again") void detect();
    else if (a === "online") {
      settings.set({ kb: { ...settings.get().kb, provider: "online", model: "" } });
      closeKbSetup();
    } else if (a === "adv" || a === "close") closeKbSetup();
  });
}

/**
 * 設定頁：整頁，左邊是分類、右邊是內容。
 * 分類用 registerSection 登記（清單驅動）：之後要加一類（主題、提示詞、對話紀錄…）只要再登記一筆。
 * 這裡也負責把特效開關套用到畫面上；主題在 theme/apply.ts。
 */
import { applyCodeStyle, CODE_STYLES } from "./code-hl";
import { type Key, LANGS, type Lang, onLangChange, t } from "../i18n";
import * as api from "../data/api";
import { settings, type Settings } from "../state/settings";
import { $ } from "./dom";
import type { SectionId } from "../app/registry-ids";
import { toast } from "./toast";
import { sfx } from "./sound";
import { openAiSetup } from "./ai-setup";
import { ask } from "./dialog";
import { DEFAULT_TIER_CUTS, MAX_TIERS, sanitizeTierCuts } from "../graph/tiers";
import { exportSettings, importSettings } from "../state/settings-file";
import { version as appVersion } from "../../package.json";

export interface SettingsSection {
  id: SectionId;
  icon: string;
  label: Key;
  desc?: Key;
  /** 在分類清單中的位置（小的在前）；不給時依登記順序排在最後 */
  order?: number;
  /** 內容（登記時移進設定頁；之後一直留在這裡） */
  body: HTMLElement;
  /** 切到這一類時呼叫（重新整理內容）；arg 由 openSettings 傳入 */
  onShow?(arg?: unknown): void | Promise<void>;
}

const sections: SettingsSection[] = [];
let current = "";

/** 分類的圖示與名稱（說明 Q&A、AI 助手的「前往設定」按鈕用） */
export function sectionInfo(id: string): { icon: string; label: Key } | undefined {
  const s = sections.find((x) => x.id === id);
  return s && { icon: s.icon, label: s.label };
}

export const settingsOpen = () => $("setDlg").classList.contains("show");

export function registerSection(s: SettingsSection): void {
  sections.push({ ...s, order: s.order ?? (sections.length + 1) * 10 });
  sections.sort((a, b) => a.order! - b.order!);
  const wrap = document.createElement("section");
  wrap.className = "st-sec";
  wrap.dataset.sec = s.id;
  wrap.innerHTML = `<h2 class="st-h"><span data-i18n="${s.label}">${t(s.label)}</span></h2>${s.desc ? `<p class="st-desc" data-i18n="${s.desc}">${t(s.desc)}</p>` : ""}`;
  s.body.hidden = false;
  wrap.appendChild(s.body);
  $("setPane").appendChild(wrap);
  renderNav();
}

function renderNav() {
  $("setNav").innerHTML = sections
    .map((s) => `<button type="button" data-sec="${s.id}"${s.id === current ? ' class="on"' : ""}><i>${s.icon}</i><span>${t(s.label)}</span></button>`)
    .join("");
}

function show(id: string, arg?: unknown) {
  const s = sections.find((x) => x.id === id) ?? sections[0];
  if (!s) return;
  current = s.id;
  for (const el of $("setPane").querySelectorAll<HTMLElement>(".st-sec")) el.hidden = el.dataset.sec !== s.id;
  renderNav();
  $("setPane").scrollTop = 0;
  void s.onShow?.(arg);
}

/** 打開設定頁；id：要顯示的分類（不給時回到上次看的） */
export function openSettings(id?: SectionId, arg?: unknown): void {
  $("setDlg").classList.add("show");
  show(id ?? current, arg);
}

export function closeSettings(): void {
  $("setDlg").classList.remove("show");
}

// ---- 內建的分類：外觀、語言、環境 ----

type BoolKey = "fx" | "sound" | "showLinks" | "meta" | "coords";
const TOGGLES: { key: BoolKey; label: Key; desc: Key }[] = [
  { key: "fx", label: "set.fx", desc: "set.fx.desc" },
  { key: "sound", label: "set.sound", desc: "set.sound.desc" },
  { key: "showLinks", label: "set.links", desc: "set.links.desc" },
  { key: "meta", label: "set.meta", desc: "set.meta.desc" },
  { key: "coords", label: "set.coords", desc: "set.coords.desc" },
];

const appearance = document.createElement("div");
function renderAppearance(s: Settings) {
  // 正在輸入等級名次時不要重畫
  if (appearance.contains(document.activeElement) && (document.activeElement as HTMLElement).dataset.tier != null) return;
  const inputs = Array.from({ length: MAX_TIERS }, (_, i) => `<input type="text" inputmode="numeric" data-tier="${i}" value="${s.tiers[i] ?? ""}" placeholder="—"><i>%</i>`).join("");
  // 音效打開時，音量緊接在開關下面
  const vol =
    `<label class="st-field"><span><b>${t("set.soundVol")}</b><small>${t("set.soundVol.desc")}</small></span>` +
    `<input type="range" class="st-range" min="0" max="100" step="5" data-sound-vol value="${s.soundVol}"><i class="st-range-n">${s.soundVol}</i></label>`;
  appearance.innerHTML =
    TOGGLES.map(
      (x) =>
        `<label class="sm-row"><span><b>${t(x.label)}</b><small>${t(x.desc)}</small></span><input type="checkbox" data-set="${x.key}"${s[x.key] ? " checked" : ""}><i class="sw"></i></label>` +
        (x.key === "sound" && s.sound ? vol : ""),
    ).join("") +
    `<label class="st-field"><span><b>${t("set.codeStyle")}</b><small>${t("set.codeStyle.desc")}</small></span>` +
    `<select data-hl-style>${CODE_STYLES.map((c) => `<option value="${c.id}"${c.id === s.codeStyle ? " selected" : ""}>${t(c.label)}</option>`).join("")}</select></label>` +
    `<div class="st-field"><span><b>${t("set.tiers")}</b><small>${t("set.tiers.desc")}</small></span>` +
    `<span class="st-tiers">${inputs}</span><button type="button" class="st-btn" data-tier-reset>${t("set.tiers.reset")}</button></div>`;
}

/** 讀等級名次的輸入框：空白的略過（少一層）；不合法時回傳 null */
function readTiers(): number[] | null {
  const nums = [...appearance.querySelectorAll<HTMLInputElement>("[data-tier]")].map((el) => el.value.trim()).filter(Boolean).map(Number);
  if (!nums.length) return null;
  const ok = sanitizeTierCuts(nums);
  return ok === DEFAULT_TIER_CUTS && nums.join() !== DEFAULT_TIER_CUTS.join() ? null : ok;
}

const language = document.createElement("div");
function renderLanguage(s: Settings) {
  language.innerHTML =
    `<label class="st-field"><span><b>${t("set.lang.ui")}</b><small>${t("set.lang.ui.desc")}</small></span>` +
    `<select data-lang>${LANGS.map((l) => `<option value="${l.id}"${l.id === s.lang ? " selected" : ""}>${l.name}</option>`).join("")}</select></label>`;
}

const env = document.createElement("div");
let dataPath = "";
function renderEnv() {
  env.innerHTML =
    `<div class="st-field"><span><b>${t("set.aiSetup")}</b><small>${t("set.aiSetup.desc")}</small></span>` +
    `<button type="button" class="st-btn" data-ai-setup>${t("set.aiSetup.open")}</button></div>` +
    `<div class="st-field"><span><b>${t("set.dataDir")}</b><small>${t("set.dataDir.desc")}</small><code class="st-path">${dataPath.replace(/[&<>]/g, "")}</code></span>` +
    `<button type="button" class="st-btn" data-open-dir>${t("set.dataDir.open")}</button></div>` +
    `<div class="st-field"><span><b>${t("set.file")}</b><small>${t("set.file.desc")}</small></span>` +
    `<button type="button" class="st-btn" data-set-export>${t("set.file.export")}</button><button type="button" class="st-btn" data-set-import>${t("set.file.import")}</button></div>`;
}

async function exportSettingsFile() {
  const d = new Date();
  const name = `neurovault-settings-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}.json`;
  const path = await api.settingsStore.exportFile(exportSettings(settings.get(), appVersion), name);
  if (path) toast(t("set.file.exported", { path }));
}

async function importSettingsFile() {
  const text = await api.settingsStore.importRead();
  if (text == null) return;
  const next = importSettings(text, settings.get());
  if (!next) return toast(t("set.file.bad"));
  if (!(await ask({ title: t("set.file.import"), msg: t("set.file.ask"), ok: t("set.file.importOk") }))) return;
  settings.set(next);
  toast(t("set.file.imported"));
}

/** 把外觀設定套用到畫面上（主題由 theme/apply.ts 套用） */
function applyLook(s: Settings) {
  document.body.classList.toggle("no-fx", !s.fx);
  applyCodeStyle(s.codeStyle);
}

export function initSettingsPage(): void {
  $("btnSettings").addEventListener("click", () => (settingsOpen() ? closeSettings() : openSettings()));
  $("setClose").addEventListener("click", closeSettings);
  $("setDlg").addEventListener("mousedown", (e) => {
    if (e.target === $("setDlg")) closeSettings();
  });
  $("setNav").addEventListener("click", (e) => {
    const id = (e.target as Element).closest<HTMLElement>("[data-sec]")?.dataset.sec;
    if (id) show(id);
  });
  // 設定頁裡打字時不觸發畫布快捷鍵
  $("setPane").addEventListener("keydown", (e) => e.stopPropagation());
  $("setPane").addEventListener("change", (e) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    const key = (el as HTMLInputElement).dataset.set as BoolKey | undefined;
    if (key) {
      settings.set({ [key]: (el as HTMLInputElement).checked });
      if (key === "sound") sfx("select");
    } else if ("soundVol" in el.dataset) {
      settings.set({ soundVol: Number(el.value) });
      sfx("select");
    }
    else if ("lang" in el.dataset) settings.set({ lang: el.value as Lang });
    else if ("hlStyle" in el.dataset) settings.set({ codeStyle: el.value });
    else if (el.dataset.tier != null) {
      const tiers = readTiers();
      if (tiers) settings.set({ tiers });
      else toast(t("set.tiers.bad"));
      (el as HTMLInputElement).blur();
      renderAppearance(settings.get());
    }
  });
  env.addEventListener("click", (e) => {
    const el = e.target as Element;
    if (el.closest("[data-open-dir]")) api.dataDir.open().catch((err: Error) => toast(err.message));
    else if (el.closest("[data-set-export]")) exportSettingsFile().catch((err: Error) => toast(err.message));
    else if (el.closest("[data-set-import]")) importSettingsFile().catch((err: Error) => toast(err.message));
    else if (el.closest("[data-ai-setup]")) {
      closeSettings();
      openAiSetup();
    }
  });
  // 拖動音量時即時顯示數字（放開時才存）
  appearance.addEventListener("input", (e) => {
    const el = e.target as HTMLInputElement;
    if ("soundVol" in el.dataset) (el.nextElementSibling as HTMLElement).textContent = el.value;
  });
  appearance.addEventListener("click", (e) => {
    if ((e.target as Element).closest("[data-tier-reset]")) settings.set({ tiers: DEFAULT_TIER_CUTS });
  });

  registerSection({ id: "appearance", icon: "🎨", label: "set.sec.appearance", desc: "set.sec.appearance.desc", body: appearance });
  registerSection({ id: "language", icon: "🌐", label: "set.sec.language", desc: "set.sec.language.desc", body: language });
  registerSection({
    id: "env",
    icon: "🧭",
    label: "set.sec.env",
    desc: "set.sec.env.desc",
    body: env,
    async onShow() {
      if (!dataPath) dataPath = await api.dataDir.path().catch(() => "");
      renderEnv();
    },
  });
  current = "appearance";

  settings.subscribe((s) => {
    applyLook(s);
    renderAppearance(s);
    renderLanguage(s);
  });
  onLangChange(() => {
    renderNav();
    renderEnv();
  });
  applyLook(settings.get());
  renderAppearance(settings.get());
  renderLanguage(settings.get());
}

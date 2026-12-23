/**
 * 「AI 提示詞」頁籤裡的 AI 參數區：依功能設定 Temperature、Top P、Top K、Repeat Penalty、Think、Think Level。
 * 每個參數有「使用」勾選，沒勾就不送（照程式預設）。參數清單在 ai/params.ts。
 */
import { providerName } from "../ai/config";
import { type FeatureId, featureOf, LEVELS, type ParamKey, PARAMS, type ParamValue, startValue } from "../ai/params";
import { type Key, t } from "../i18n";
import { settings } from "../state/settings";

function control(p: (typeof PARAMS)[number], v: ParamValue) {
  if (p.kind === "bool")
    return `<select data-pv="${p.key}"><option value="1"${v === true ? " selected" : ""}>${t("ap.think.on")}</option><option value="0"${v === false ? " selected" : ""}>${t("ap.think.off")}</option></select>`;
  if (p.kind === "level")
    return `<select data-pv="${p.key}">${LEVELS.map((l) => `<option value="${l}"${v === l ? " selected" : ""}>${t(`ap.level.${l}` as Key)}</option>`).join("")}</select>`;
  return `<input type="number" data-pv="${p.key}" min="${p.min}" max="${p.max}" step="${p.step}" value="${v}">`;
}

/** 某個功能的參數區 HTML */
export function paramsHtml(f: FeatureId): string {
  const def = featureOf(f);
  const fp = settings.get().aiParams[f] ?? {};
  const prov = settings.get().ai.active;
  const rows = PARAMS.map((p) => {
    const s = fp[p.key];
    const on = !!s?.on;
    const unsup = !p.support.includes(prov);
    return (
      `<div class="ap-row${on ? " on" : ""}${unsup ? " unsup" : ""}" data-param="${p.key}">` +
      `<div class="ap-l"><label class="ap-use"><input type="checkbox" data-pon="${p.key}"${on ? " checked" : ""}><b>${t(p.label)}</b></label>` +
      `<small>${t(p.desc)}${unsup ? `<em>${t("ap.unsupported", { p: providerName(prov) })}</em>` : ""}</small></div>` +
      control(p, s?.v ?? startValue(f, p)) +
      "</div>"
    );
  }).join("");
  return (
    `<div class="ap-box" data-feature="${f}"><h3 class="th-h">${t("ap.title")}</h3>` +
    `<p class="pr-warn">⚠ ${t("ap.warn")}</p>` +
    (def.format ? `<p class="pr-warn">⚠ ${t("ap.warn.format")}</p>` : "") +
    rows +
    `<p class="st-desc">${t("ap.default", { t: def.temperature })}</p></div>`
  );
}

function read(p: (typeof PARAMS)[number], el: HTMLInputElement | HTMLSelectElement): ParamValue | null {
  if (p.kind === "bool") return el.value === "1";
  if (p.kind === "level") return el.value;
  const n = Number(el.value);
  if (el.value.trim() === "" || !Number.isFinite(n)) return null;
  return Math.min(p.max!, Math.max(p.min!, p.key === "top_k" ? Math.round(n) : n));
}

function save(f: FeatureId, key: ParamKey, patch: { on?: boolean; v?: ParamValue }) {
  const all = settings.get().aiParams;
  const fp = { ...(all[f] ?? {}) };
  const p = PARAMS.find((x) => x.key === key)!;
  const cur = fp[key] ?? { on: false, v: startValue(f, p) };
  fp[key] = { ...cur, ...patch };
  settings.set({ aiParams: { ...all, [f]: fp } });
}

/** 處理參數區的變更（掛在設定區塊的 change 事件上）；不是參數區的事件回傳 false */
export function handleParamsChange(e: Event): boolean {
  const el = e.target as HTMLInputElement | HTMLSelectElement;
  const box = el.closest<HTMLElement>(".ap-box");
  if (!box) return false;
  const f = box.dataset.feature as FeatureId;
  const row = el.closest<HTMLElement>(".ap-row")!;
  const key = row.dataset.param as ParamKey;
  const p = PARAMS.find((x) => x.key === key)!;
  if ("pon" in el.dataset) {
    const on = (el as HTMLInputElement).checked;
    // 勾選時一併記下目前欄位的值
    const v = read(p, row.querySelector<HTMLInputElement | HTMLSelectElement>("[data-pv]")!);
    save(f, key, v == null ? { on } : { on, v });
    row.classList.toggle("on", on);
  } else if ("pv" in el.dataset) {
    const v = read(p, el);
    if (v == null) return true;
    if (p.kind === "number") (el as HTMLInputElement).value = String(v);
    save(f, key, { v });
  }
  return true;
}

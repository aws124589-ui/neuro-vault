/**
 * 設定存檔：啟動時從 settings.json 讀入，之後有改變就延遲 0.3 秒寫回。
 * 讀入的值一律驗證；不認得或型別不對的欄位直接忽略（使用預設值）。
 */
import { sanitizeAi } from "../ai/config";
import * as api from "../data/api";
import { isLang, LANGS } from "../i18n";
import { sanitizePrompts } from "../ai/prompts/editable";
import { sanitizeParams } from "../ai/params";
import { isBuildLevel, isChatMode } from "../ai/chat";
import { sanitizeLayout } from "../graph/layout-prefs";
import { sanitizeKb } from "../ai/kb-config";
import { sanitizeOrganize } from "../organize/config";
import { sanitizeTierCuts } from "../graph/tiers";
import { BOOST_MAX, BOOST_MIN } from "../ai/boost-level";
import { type CustomTheme, MAX_CUSTOM, sanitizeCustom } from "../theme/themes";
import { AUTO_LOCK_MAX, BOXES, DLGS, MAX_QUICK, type Settings, settings } from "./settings";

const SORT_KEYS = ["deg", "id", "az"] as const;

/** 只留下合法的欄位。 */
export function sanitize(raw: unknown): Partial<Settings> {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out: Partial<Settings> = {};
  if (isLang(r.lang)) out.lang = r.lang;
  for (const k of ["fx", "sound", "showLinks", "meta", "coords", "panelOpen", "tbFold", "hintFold", "noteIdx", "noteTree", "aiOff", "aiSetupSeen", "saveChats", "chatDirect"] as const) if (typeof r[k] === "boolean") out[k] = r[k] as boolean;
  if (Number.isInteger(r.soundVol) && (r.soundVol as number) >= 0 && (r.soundVol as number) <= 100) out.soundVol = r.soundVol as number;
  if (typeof r.pvH === "number" && r.pvH >= 0 && r.pvH <= 5000) out.pvH = Math.round(r.pvH);
  if (Number.isInteger(r.boost) && (r.boost as number) >= BOOST_MIN && (r.boost as number) <= BOOST_MAX) out.boost = r.boost as number;
  if (r.tiers !== undefined) out.tiers = sanitizeTierCuts(r.tiers);
  if (Array.isArray(r.customThemes)) {
    const seen = new Set<string>();
    out.customThemes = r.customThemes
      .map(sanitizeCustom)
      .filter((c): c is CustomTheme => !!c && !seen.has(c.id) && !!seen.add(c.id))
      .slice(0, MAX_CUSTOM);
  }
  // 主題 id 不存在時 resolveTheme 會退回預設主題；舊版只有「辦公模式」開關
  if (typeof r.theme === "string" && r.theme.length <= 48) out.theme = r.theme;
  else if (r.light === true) out.theme = "office";
  if (SORT_KEYS.includes(r.sortKey as (typeof SORT_KEYS)[number])) out.sortKey = r.sortKey as Settings["sortKey"];
  if (r.sortDir === 1 || r.sortDir === -1) out.sortDir = r.sortDir;
  if (r.dlgPx && typeof r.dlgPx === "object") {
    const w = r.dlgPx as Record<string, unknown>;
    const ok = (v: unknown): v is number => typeof v === "number" && v >= 0 && v <= 20000;
    out.dlgPx = Object.fromEntries(DLGS.map((id) => [id, ok(w[id]) ? Math.round(w[id]) : 0])) as Settings["dlgPx"];
  }
  if (r.boxPx && typeof r.boxPx === "object") {
    const b = r.boxPx as Record<string, unknown>;
    const ok = (v: unknown): v is number => typeof v === "number" && v >= 0 && v <= 20000;
    out.boxPx = Object.fromEntries(
      BOXES.map((id) => {
        const v = (b[id] && typeof b[id] === "object" ? b[id] : {}) as Record<string, unknown>;
        return [id, { w: ok(v.w) ? Math.round(v.w) : 0, h: ok(v.h) ? Math.round(v.h) : 0 }];
      }),
    ) as Settings["boxPx"];
  }
  if (Number.isInteger(r.autoLock) && (r.autoLock as number) >= 0 && (r.autoLock as number) <= AUTO_LOCK_MAX) out.autoLock = r.autoLock as number;
  if (r.ai !== undefined) out.ai = sanitizeAi(r.ai);
  if (r.prompts !== undefined) out.prompts = sanitizePrompts(r.prompts, LANGS.map((l) => l.id));
  if (isChatMode(r.chatMode)) out.chatMode = r.chatMode;
  if (isBuildLevel(r.buildLevel)) out.buildLevel = r.buildLevel;
  if (typeof r.codeStyle === "string" && r.codeStyle.length <= 24) out.codeStyle = r.codeStyle;
  if (r.autoParams && typeof r.autoParams === "object") {
    // 流程 id → { 參數 id: 數字 }；範圍在用的時候才夾（clampParams），這裡只留數字
    out.autoParams = Object.fromEntries(
      Object.entries(r.autoParams as Record<string, unknown>)
        .filter(([, v]) => v && typeof v === "object")
        .map(([k, v]) => [k, Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, n]) => typeof n === "number" && Number.isFinite(n)))]),
    ) as Settings["autoParams"];
  }
  if (Array.isArray(r.aiAuthorized)) out.aiAuthorized = r.aiAuthorized.filter((x): x is string => typeof x === "string");
  if (r.aiParams !== undefined) out.aiParams = sanitizeParams(r.aiParams);
  if (r.layout !== undefined) out.layout = sanitizeLayout(r.layout);
  if (r.vecLink && typeof r.vecLink === "object") {
    const v = r.vecLink as Record<string, unknown>;
    const max = Number(v.max);
    const min = Number(v.min);
    out.vecLink = { max: Number.isInteger(max) && max >= 1 && max <= 10 ? max : 3, min: Number.isFinite(min) && min >= 0.3 && min <= 0.99 ? Math.round(min * 100) / 100 : 0.7 };
  }
  if (r.kb !== undefined) out.kb = sanitizeKb(r.kb);
  if (r.organize !== undefined) out.organize = sanitizeOrganize(r.organize);
  if (r.quick && typeof r.quick === "object") {
    const q = r.quick as Record<string, unknown>;
    const n = q.count as number;
    out.quick = {
      count: Number.isInteger(n) && n >= 0 && n <= MAX_QUICK ? n : 2,
      slots: Array.isArray(q.slots) ? q.slots.slice(0, MAX_QUICK).map((s) => (typeof s === "string" ? s : "")) : [],
    };
  }
  return out;
}

let timer: number | undefined;

/** 還沒寫回的設定馬上存檔（關閉程式前呼叫） */
export async function flushSettings(): Promise<void> {
  if (timer === undefined) return;
  clearTimeout(timer);
  timer = undefined;
  await api.settingsStore.save(settings.get()).catch(() => {});
}

/** 讀入設定並開始自動存檔。讀取失敗時使用預設值，不影響啟動。 */
export async function initSettingsPersistence(): Promise<void> {
  try {
    settings.set(sanitize(await api.settingsStore.load()));
  } catch {
    // 讀不到就用預設值
  }
  settings.subscribe((s) => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = undefined;
      void api.settingsStore.save(s).catch(() => {});
    }, 300);
  });
}

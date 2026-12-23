/**
 * 主題：底色風格（深色＝霓虹特效；淺色＝辦公簡潔）＋ 9 個顏色。
 * 內建主題用 BUILTIN 登記（清單驅動）：要加一個只要再加一筆。
 * 使用者的自訂主題存在設定裡（settings.customThemes），格式和內建的一樣。
 * 這裡只有純計算；套用到畫面上在 apply.ts。
 */
import type { Key } from "../i18n";
import { isHex, isReddish, mix, rgba, triplet } from "./color";

export type ThemeBase = "dark" | "light";

export interface ThemeColors {
  /** 主色：按鈕、外框、格線 */
  accent: string;
  /** 輔色：完成、草稿、新增 */
  accent2: string;
  /** 連結模式與連線 */
  link: string;
  /** 問答路徑、提醒 */
  gold: string;
  /** 刪除、錯誤 */
  danger: string;
  /** 激活、AI */
  ai: string;
  /** 文字 */
  text: string;
  /** 次要文字 */
  dim: string;
  /** 背景 */
  bg: string;
}

export const COLOR_KEYS = ["accent", "accent2", "link", "gold", "danger", "ai", "text", "dim", "bg"] as const satisfies readonly (keyof ThemeColors)[];

export interface BuiltinTheme {
  id: string;
  name: Key;
  base: ThemeBase;
  colors: ThemeColors;
}

export interface CustomTheme {
  id: string;
  /** 使用者取的名字 */
  name: string;
  base: ThemeBase;
  colors: ThemeColors;
}

/** 解析後的主題（內建或自訂） */
export interface Theme {
  id: string;
  base: ThemeBase;
  colors: ThemeColors;
}

export const DEFAULT_THEME = "neon";
/** 自訂主題最多幾個 */
export const MAX_CUSTOM = 20;

export const BUILTIN: BuiltinTheme[] = [
  {
    id: "neon",
    name: "theme.neon",
    base: "dark",
    colors: { accent: "#00e5ff", accent2: "#00ff9d", link: "#ff3ea5", gold: "#ffc14d", danger: "#ff4d6a", ai: "#b57bff", text: "#cfe3ea", dim: "#5f7480", bg: "#04070c" },
  },
  {
    id: "amber",
    name: "theme.amber",
    base: "dark",
    colors: { accent: "#ffb347", accent2: "#c8f06a", link: "#ff6b4a", gold: "#ffe08a", danger: "#ff4d6a", ai: "#d39bff", text: "#ecdfcc", dim: "#7f705e", bg: "#0a0704" },
  },
  {
    id: "forest",
    name: "theme.forest",
    base: "dark",
    colors: { accent: "#3dff8f", accent2: "#c4ff5c", link: "#36c8ff", gold: "#ffd34d", danger: "#ff5470", ai: "#a48cff", text: "#cdeedb", dim: "#5b7a68", bg: "#030a06" },
  },
  {
    id: "sakura",
    name: "theme.sakura",
    base: "dark",
    colors: { accent: "#ff7eb6", accent2: "#7cf0d0", link: "#ffb86b", gold: "#ffd479", danger: "#ff4d6a", ai: "#b9a0ff", text: "#f0dbe5", dim: "#82687a", bg: "#0b0509" },
  },
  {
    id: "office",
    name: "theme.office",
    base: "light",
    colors: { accent: "#1f7a99", accent2: "#1e8a5a", link: "#b8326e", gold: "#b07a12", danger: "#c7314f", ai: "#7b3fd0", text: "#2a3845", dim: "#66757f", bg: "#f3f5f7" },
  },
  {
    id: "paper",
    name: "theme.paper",
    base: "light",
    colors: { accent: "#9a5b1e", accent2: "#4f7f2a", link: "#b23a48", gold: "#a8770c", danger: "#c0392b", ai: "#6c4bb4", text: "#3a3128", dim: "#74695c", bg: "#f6f1e7" },
  },
];

const builtinOf = (id: string) => BUILTIN.find((b) => b.id === id);

/** 依 id 找主題；找不到時用預設主題 */
export function resolveTheme(id: string, custom: CustomTheme[]): Theme {
  const t = custom.find((c) => c.id === id) ?? builtinOf(id) ?? builtinOf(DEFAULT_THEME)!;
  return { id: t.id, base: t.base, colors: t.colors };
}

/** 驗證自訂主題；不合法的顏色用同底色的內建主題補上 */
export function sanitizeCustom(raw: unknown): CustomTheme | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !/^c-[\w-]{1,40}$/.test(r.id)) return null;
  const base: ThemeBase = r.base === "light" ? "light" : "dark";
  const fallback = (base === "light" ? builtinOf("office") : builtinOf(DEFAULT_THEME))!.colors;
  const rc = (r.colors && typeof r.colors === "object" ? r.colors : {}) as Record<string, unknown>;
  const colors = {} as ThemeColors;
  for (const k of COLOR_KEYS) colors[k] = isHex(rc[k]) ? (rc[k] as string).toLowerCase() : fallback[k];
  const name = typeof r.name === "string" && r.name.trim() ? r.name.trim().slice(0, 24) : "Custom";
  return { id: r.id, name, base, colors };
}

/** 畫面用的 CSS 變數（名稱沿用舊的 --cy、--gn…） */
export function cssVars(th: Theme): Record<string, string> {
  const c = th.colors;
  const white = "#ffffff";
  // 「醒目的字」與各色的淡色版：深色風格往白色調（深底上才看得到）；
  // 淺色風格反過來往文字色調深，否則在白底上幾乎看不見
  const light = th.base === "light";
  const hi = light ? mix(c.text, "#000000", 0.25) : mix(c.accent, white, 0.9);
  const pale = (col: string, amt: number) => (light ? mix(col, c.text, 0.3) : mix(col, white, amt));
  const vars: Record<string, string> = {
    "--cy": c.accent,
    "--gn": c.accent2,
    "--mg": c.link,
    "--am": c.gold,
    "--rd": c.danger,
    "--vi": c.ai,
    "--ink": c.text,
    "--dim": c.dim,
    "--bg": c.bg,
    // 深色風格裡的淡色字（舊版寫死的 #e8fbff、#9fffd6 等，改由主色推算）
    "--hi": hi,
    "--ink2": mix(c.text, c.accent, 0.2),
    "--mint": pale(c.accent2, 0.43),
    "--gn-pale": pale(c.accent2, 0.7),
    "--rd-pale": pale(c.danger, 0.5),
    "--am-pale": pale(c.gold, 0.45),
    "--vi-pale": pale(c.ai, 0.7),
    "--mg-pale": pale(c.link, 0.8),
    // 多選的標記（批量工具列；畫布上用 canvasPalette 的 pick）
    "--pick": pickColor(c.accent, light),
  };
  const rgbs: Record<string, string> = {
    cy: c.accent,
    gn: c.accent2,
    mg: c.link,
    am: c.gold,
    rd: c.danger,
    vi: c.ai,
    ink: c.text,
    dim: c.dim,
    bg: c.bg,
    // 面板底色：比背景稍微帶一點主色
    panel: mix(c.bg, c.accent, 0.03),
    mint: pale(c.accent2, 0.43),
    hi,
    pick: pickColor(c.accent, light),
  };
  for (const [k, v] of Object.entries(rgbs)) vars[`--${k}-rgb`] = triplet(v);
  return vars;
}

/** 畫布（Canvas）用的顏色 */
export interface CanvasPalette {
  accent: string;
  link: string;
  gold: string;
  goldText: string;
  goldBg: string;
  danger: string;
  ai: string;
  draft: string;
  draftText: string;
  label: string;
  labelHi: string;
  sub: string;
  mark: string;
  markFill: string;
  hint: string;
  gridCell: string;
  gridZone: string;
  /** 深色風格中央的微光；淺色是 null */
  ambient: string | null;
  /** 多選（右鍵框選、篩選）的標記：一律紅色，主色偏紅時改用反色綠，和主題色分得開 */
  pick: string;
}

/** 多選標記的顏色（淺色主題用深一點的，白底上才清楚）；畫布與批量工具列共用 */
export function pickColor(accent: string, light: boolean): string {
  if (isReddish(accent)) return light ? "#0f9d58" : "#2bff88";
  return light ? "#d92030" : "#ff3344";
}

export function canvasPalette(th: Theme): CanvasPalette {
  const c = th.colors;
  const black = "#000000";
  const white = "#ffffff";
  if (th.base === "light")
    return {
      accent: c.accent,
      link: rgba(c.link, 0.85),
      gold: c.gold,
      goldText: mix(c.gold, black, 0.5),
      goldBg: rgba(mix(c.gold, white, 0.94), 0.97),
      danger: c.danger,
      ai: c.ai,
      draft: c.accent2,
      draftText: mix(c.accent2, black, 0.6),
      label: c.text,
      labelHi: mix(c.text, black, 0.5),
      sub: c.dim,
      mark: mix(c.accent, black, 0.2),
      markFill: rgba(mix(c.accent, black, 0.2), 0.1),
      hint: rgba(mix(c.text, c.accent, 0.5), 0.35),
      gridCell: rgba(c.text, 0.045),
      gridZone: rgba(c.text, 0.09),
      ambient: null,
      pick: pickColor(c.accent, true),
    };
  const hi = mix(c.accent, white, 0.9);
  return {
    accent: c.accent,
    link: rgba(c.link, 0.85),
    gold: c.gold,
    goldText: mix(c.gold, white, 0.65),
    goldBg: rgba(mix(c.gold, black, 0.9), 0.92),
    danger: c.danger,
    ai: c.ai,
    draft: mix(c.accent2, white, 0.43),
    draftText: mix(c.accent2, white, 0.85),
    label: rgba(mix(c.text, white, 0.15), 0.88),
    labelHi: rgba(hi, 0.96),
    sub: rgba(mix(c.dim, c.text, 0.3), 0.7),
    mark: hi,
    markFill: rgba(hi, 0.08),
    hint: rgba(c.accent, 0.28),
    gridCell: rgba(c.accent, 0.045),
    gridZone: rgba(c.accent, 0.08),
    ambient: rgba(mix(c.accent, black, 0.55), 0.1),
    pick: pickColor(c.accent, false),
  };
}

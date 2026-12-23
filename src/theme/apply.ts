/**
 * 把目前的主題套用到畫面：CSS 變數放在 <html>，淺色風格加上 body.theme-light。
 * 畫布從 palette() 取顏色；其他模組用 isLight() 判斷深淺。
 * 都直接從設定算出來（有快取），不受設定訂閱者的執行順序影響。
 */
import { settings } from "../state/settings";
import { type CanvasPalette, canvasPalette, type CustomTheme, cssVars, DEFAULT_THEME, resolveTheme, type Theme, type ThemeBase } from "./themes";

let memo: { id: string; custom: CustomTheme[]; th: Theme; pal: CanvasPalette } | null = null;

function get() {
  const s = settings.get();
  if (!memo || memo.id !== s.theme || memo.custom !== s.customThemes) {
    const th = resolveTheme(s.theme, s.customThemes);
    memo = { id: s.theme, custom: s.customThemes, th, pal: canvasPalette(th) };
  }
  return memo;
}

export const currentTheme = () => get().th;
export const palette = () => get().pal;
export const isLight = () => get().th.base === "light";

/** 上一次用的深色／淺色主題（切換深淺色時回到它） */
const last: Record<ThemeBase, string> = { dark: DEFAULT_THEME, light: "office" };

/** 在深色與淺色主題之間切換 */
export function toggleLightDark(): void {
  const th = currentTheme();
  last[th.base] = th.id;
  settings.set({ theme: last[th.base === "light" ? "dark" : "light"] });
}

/** 開始依設定套用主題 */
export function initTheme(): void {
  let key = "";
  const update = () => {
    const th = currentTheme();
    const k = JSON.stringify(th);
    if (k === key) return;
    key = k;
    const root = document.documentElement.style;
    for (const [name, v] of Object.entries(cssVars(th))) root.setProperty(name, v);
    document.body.classList.toggle("theme-light", th.base === "light");
  };
  update();
  settings.subscribe(update);
}

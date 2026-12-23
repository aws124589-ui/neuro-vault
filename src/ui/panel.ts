import { settings } from "../state/settings";
import { $ } from "./dom";

/** 右側面板目前是否展開。 */
export function panelOpen(): boolean {
  return !$("panel").classList.contains("collapsed");
}

/** 面板佔用的寬度（收合時為 0），畫布用來計算可視區域。 */
export function panelWidth(): number {
  return panelOpen() ? $("panel").offsetWidth : 0;
}

export function openPanel(): void {
  if (!panelOpen()) setPanel(true);
}

export function closePanel(): void {
  if (panelOpen()) setPanel(false);
}

function setPanel(open: boolean) {
  if (settings.get().panelOpen !== open) settings.set({ panelOpen: open });
  apply(open);
}

function apply(open: boolean) {
  $("panel").classList.toggle("collapsed", !open);
  document.body.classList.toggle("panel-open", open);
}

/** 右側面板：收合與展開。 */
export function initPanel(): void {
  $("btnCollapse").addEventListener("click", () => setPanel(false));
  $("btnExpand").addEventListener("click", () => setPanel(true));
  apply(settings.get().panelOpen);
  settings.subscribe((s) => apply(s.panelOpen));
}

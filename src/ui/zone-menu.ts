/** 區塊上色選單：8 種顏色加上「清除顏色」。 */
import { $ } from "./dom";
import { t } from "../i18n";

export const ZONE_COLORS = ["#00e5ff", "#00ff9d", "#ff3ea5", "#ffc14d", "#5c8aff", "#b06bff", "#ff6b3d", "#e8f1ff"];

let resolver: ((color: string | null | undefined) => void) | null = null;

export function zoneMenuOpen(): boolean {
  return $("zoneMenu").style.display === "block";
}

/** 關閉選單（視為取消）。 */
export function closeZoneMenu(): void {
  $("zoneMenu").style.display = "none";
  const r = resolver;
  resolver = null;
  r?.(undefined);
}

/**
 * 在螢幕 (sx, sy) 旁打開選單。
 * 回傳選的顏色；null 代表清除顏色；undefined 代表取消。
 */
export function pickZoneColor(sx: number, sy: number, title: string, current: string | null): Promise<string | null | undefined> {
  closeZoneMenu();
  const m = $("zoneMenu");
  m.innerHTML =
    `<div class="zm-title">${title}</div><div class="zm-sw">` +
    ZONE_COLORS.map((c) => `<button type="button" class="zm-c${c === current ? " on" : ""}" data-c="${c}" style="--c:${c}"></button>`).join("") +
    `</div><button type="button" class="zm-clear" data-c="">${t("zone.clear")}</button>`;
  m.style.display = "block";
  m.style.left = `${Math.max(8, Math.min(window.innerWidth - m.offsetWidth - 8, sx + 12))}px`;
  m.style.top = `${Math.max(8, Math.min(window.innerHeight - m.offsetHeight - 8, sy + 12))}px`;
  return new Promise((resolve) => (resolver = resolve));
}

export function initZoneMenu(): void {
  $("zoneMenu").addEventListener("click", (e) => {
    const b = (e.target as Element).closest<HTMLElement>("[data-c]");
    if (!b) return;
    const r = resolver;
    resolver = null;
    $("zoneMenu").style.display = "none";
    r?.(b.dataset.c || null);
  });
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (zoneMenuOpen() && !(e.target as Element).closest("#zoneMenu")) closeZoneMenu();
    },
    true,
  );
}

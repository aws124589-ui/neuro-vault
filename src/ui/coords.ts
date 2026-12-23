/**
 * 頂部的座標：以格子為單位（和固定格子相同的切法），副標顯示所在的區塊（5×5 格）；選取節點時改顯示那個節點的位置。
 * 每 150 毫秒更新一次（節點會隨物理移動，不需要逐格更新）。
 */
import { type Camera, toWorld } from "../canvas/camera";
import { GRID, ZONE } from "../core/constants";
import { settings } from "../state/settings";
import { $ } from "./dom";

export interface CoordDeps {
  camera(): Camera;
  /** 選取中的節點（沒有時回傳 null） */
  selected(): { label: string; x: number; y: number } | null;
}

/** 格子編號：和固定格子相同的切法 */
export const cellOf = (v: number) => Math.floor(v / GRID);
/** 區塊編號（5×5 格，和區塊上色相同） */
export const blockOf = (v: number) => Math.floor(v / ZONE);

/** 世界座標 → 格子座標的文字 */
export function formatCoord(x: number, y: number): string {
  return `X ${cellOf(x)} · Y ${cellOf(y)}`;
}

export function initCoords(deps: CoordDeps): void {
  const box = $("coordBox");
  let mouse: { x: number; y: number } | null = null;
  const canvas = $("net");
  canvas.addEventListener("mousemove", (e) => (mouse = { x: e.clientX, y: e.clientY }));
  canvas.addEventListener("mouseleave", () => (mouse = null));
  let last = "";
  const update = () => {
    const on = settings.get().coords;
    box.style.display = on ? "" : "none";
    if (!on) return;
    const sel = deps.selected();
    const p = sel ?? (mouse ? toWorld(deps.camera(), mouse.x, mouse.y) : null);
    const xy = p ? formatCoord(p.x, p.y) : "—";
    const sub = p ? `${sel ? sel.label : "CURSOR"} · BLOCK ${blockOf(p.x)},${blockOf(p.y)}` : "CURSOR";
    const key = xy + sub;
    if (key === last) return;
    last = key;
    $("coordXY").textContent = xy;
    $("coordSub").textContent = sub;
  };
  setInterval(update, 150);
  update();
}

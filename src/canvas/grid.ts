import { GRID, ZONE } from "../core/constants";
import { type Camera, toWorld } from "./camera";

export interface GridColors {
  /** 小格線（每格 GRID） */
  cell: string;
  /** 區塊線（每 5 格一條） */
  zone: string;
}


/** 在已套用視角變換的 ctx 上畫出目前可見範圍的格線。 */
export function drawGrid(ctx: CanvasRenderingContext2D, cam: Camera, w: number, h: number, colors: GridColors): void {
  const a = toWorld(cam, 0, 0);
  const b = toWorld(cam, w, h);
  ctx.lineWidth = 1 / cam.z;
  for (const [size, color] of [
    [GRID, colors.cell],
    [ZONE, colors.zone],
  ] as const) {
    // 縮得太小時格線會糊成一片，直接略過
    if (size * cam.z < 8) continue;
    ctx.strokeStyle = color;
    ctx.beginPath();
    for (let x = Math.floor(a.x / size) * size; x <= b.x; x += size) {
      ctx.moveTo(x, a.y);
      ctx.lineTo(x, b.y);
    }
    for (let y = Math.floor(a.y / size) * size; y <= b.y; y += size) {
      ctx.moveTo(a.x, y);
      ctx.lineTo(b.x, y);
    }
    ctx.stroke();
  }
}

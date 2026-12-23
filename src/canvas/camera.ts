/** 視角：螢幕座標 = 世界座標 × z + (x, y) */
export interface Camera {
  x: number;
  y: number;
  z: number;
}

export interface Point {
  x: number;
  y: number;
}

export const Z_MIN = 0.3;
export const Z_MAX = 3;

export function clampZoom(z: number): number {
  return Math.max(Z_MIN, Math.min(Z_MAX, z));
}

export function toWorld(cam: Camera, sx: number, sy: number): Point {
  return { x: (sx - cam.x) / cam.z, y: (sy - cam.y) / cam.z };
}

export function toScreen(cam: Camera, wx: number, wy: number): Point {
  return { x: wx * cam.z + cam.x, y: wy * cam.z + cam.y };
}

/** 以螢幕上的 (sx, sy) 為中心縮放，讓那一點底下的世界座標保持不動。 */
export function zoomAt(cam: Camera, sx: number, sy: number, z: number): Camera {
  const nz = clampZoom(z);
  const w = toWorld(cam, sx, sy);
  return { x: sx - w.x * nz, y: sy - w.y * nz, z: nz };
}

/** 讓世界座標 (wx, wy) 落在可視區域 (viewW × viewH) 的正中央，縮放不變。 */
export function centerOn(cam: Camera, wx: number, wy: number, viewW: number, viewH: number): Camera {
  return { x: viewW / 2 - wx * cam.z, y: viewH / 2 - wy * cam.z, z: cam.z };
}

/**
 * 讓世界座標的範圍 box 整個落在可視區域裡（四周留 pad，上方再留 top 給分頁列、下方留 bottom 給工具列），
 * 最多放大到 maxZ；範圍很大時縮到最小縮放為止，這時放不下的方向改成對齊左邊或上面（樹根、第一群才看得到）。
 */
export function fitBox(box: { x0: number; y0: number; x1: number; y1: number }, viewW: number, viewH: number, pad = 60, top = 0, bottom = 0, maxZ = 1): Camera {
  const bw = Math.max(1, box.x1 - box.x0);
  const bh = Math.max(1, box.y1 - box.y0);
  const availW = viewW - pad * 2;
  const availH = viewH - pad * 2 - top - bottom;
  const z = clampZoom(Math.min(maxZ, availW / bw, availH / bh));
  return {
    x: bw * z > availW ? pad - box.x0 * z : viewW / 2 - ((box.x0 + box.x1) / 2) * z,
    y: bh * z > availH ? top + pad - box.y0 * z : top + (viewH - top - bottom) / 2 - ((box.y0 + box.y1) / 2) * z,
    z,
  };
}

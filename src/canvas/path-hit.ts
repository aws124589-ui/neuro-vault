/**
 * 推論路徑的線段點擊判定（世界座標）。
 */
import type { Point } from "./camera";

/** 點到線段的距離 */
export function segDist(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** 回傳離 p 最近、距離在 tol 以內的線段索引（第 i 段連接 pts[i] 與 pts[i+1]）；沒有時回傳 -1。 */
export function pathSegmentAt(p: Point, pts: (Point | null)[], tol: number): number {
  let best = -1;
  let bestD = tol;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (!a || !b) continue;
    const d = segDist(p, a, b);
    if (d <= bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

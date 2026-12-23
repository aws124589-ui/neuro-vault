/** 鍵盤導覽要用的挑選規則（沿用舊版的評分方式）。 */
import type { Point } from "../canvas/camera";

export type Direction = "up" | "down" | "left" | "right";

interface Positioned extends Point {
  id: string;
}

const VEC: Record<Direction, [number, number]> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };

/**
 * 從 from 往 dir 方向找下一個節點：只看前方（夾角約 ±67° 內、至少 6 單位遠），
 * 分數 = 前進距離 + 側向偏移 × 2.2，越小越好。找不到時回傳 undefined。
 */
export function pickInDirection<T extends Positioned>(nodes: T[], from: Positioned, dir: Direction): T | undefined {
  const [dx0, dy0] = VEC[dir];
  let best: T | undefined;
  let bestScore = Infinity;
  for (const n of nodes) {
    if (n.id === from.id) continue;
    const dx = n.x - from.x;
    const dy = n.y - from.y;
    const along = dx * dx0 + dy * dy0;
    if (along <= 6) continue;
    const perp = Math.abs(dx * dy0 - dy * dx0);
    if (perp > along * 2.4) continue;
    const score = along + perp * 2.2;
    if (score < bestScore) {
      bestScore = score;
      best = n;
    }
  }
  return best;
}

/** 離某一點最近的節點。 */
export function nearestTo<T extends Point>(nodes: T[], p: Point): T | undefined {
  let best: T | undefined;
  let bd = Infinity;
  for (const n of nodes) {
    const d = (n.x - p.x) ** 2 + (n.y - p.y) ** 2;
    if (d < bd) {
      bd = d;
      best = n;
    }
  }
  return best;
}

/** 隨機挑一個，盡量避開最近去過的；全部都去過時才從全部裡挑。 */
export function pickRandom<T extends { id: string }>(nodes: T[], exclude: string | null, recent: string[], rand = Math.random): T | undefined {
  const list = nodes.filter((n) => n.id !== exclude);
  if (!list.length) return undefined;
  const fresh = list.filter((n) => !recent.includes(n.id));
  const pool = fresh.length ? fresh : list;
  return pool[Math.floor(rand() * pool.length)];
}

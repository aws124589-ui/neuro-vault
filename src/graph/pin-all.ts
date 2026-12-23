/** 「固定全部」：把未固定的節點分到附近的空格，彼此至少隔一格（沿用舊版的排法）。 */
import { GRID } from "../core/constants";

export interface PinInput {
  id: string;
  x: number;
  y: number;
  deg: number;
  pinned: boolean;
}

const cellCenter = (v: number) => Math.floor(v / GRID) * GRID + GRID / 2;
// 格子中心剛好落在 n.5 格，用 round 的話位置差一點點就會跳到隔壁格，所以用 floor
const cellKey = (x: number, y: number) => `${Math.floor(x / GRID)},${Math.floor(y / GRID)}`;

/**
 * 回傳每個未固定節點要固定到的格子中心。連結多的節點先挑位置；
 * 從目前所在的格子往外一圈一圈找，找第一個周圍 3×3 都沒有人的格子，最多找 14 圈。
 */
export function layoutPins(nodes: PinInput[]): Map<string, { x: number; y: number }> {
  const occupied = new Set<string>();
  for (const n of nodes) if (n.pinned) occupied.add(cellKey(n.x, n.y));
  const free = (x: number, y: number) => {
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (occupied.has(cellKey(x + dx * GRID, y + dy * GRID))) return false;
    return true;
  };

  const out = new Map<string, { x: number; y: number }>();
  const todo = nodes.filter((n) => !n.pinned).sort((a, b) => b.deg - a.deg);
  for (const n of todo) {
    const cx = cellCenter(n.x);
    const cy = cellCenter(n.y);
    let best: { x: number; y: number } | null = null;
    for (let r = 0; r <= 14 && !best; r++) {
      let bd = Infinity;
      for (let dx = -r; dx <= r; dx++)
        for (let dy = -r; dy <= r; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = cx + dx * GRID;
          const y = cy + dy * GRID;
          if (!free(x, y)) continue;
          const d = (x - n.x) ** 2 + (y - n.y) ** 2;
          if (d < bd) {
            bd = d;
            best = { x, y };
          }
        }
    }
    const spot = best ?? { x: cx, y: cy };
    out.set(n.id, spot);
    occupied.add(cellKey(spot.x, spot.y));
  }
  return out;
}

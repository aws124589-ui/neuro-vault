/**
 * AI 助手的「移動節點」：從指定的格子往外找空格（格子座標，不是像素）。
 * 找到的格子彼此、以及和已經固定的節點之間至少隔一格（周圍 3×3 沒有人），看得出是分開的節點。
 */

export interface Cell {
  cx: number;
  cy: number;
}

const key = (cx: number, cy: number) => `${cx},${cy}`;
/** 最多往外找幾圈 */
const MAX_RING = 24;

/** 由近到遠的位移（同距離時依角度，結果固定） */
const OFFSETS: [number, number][] = (() => {
  const out: [number, number][] = [];
  for (let dx = -MAX_RING; dx <= MAX_RING; dx++) for (let dy = -MAX_RING; dy <= MAX_RING; dy++) out.push([dx, dy]);
  return out.sort((a, b) => a[0] ** 2 + a[1] ** 2 - (b[0] ** 2 + b[1] ** 2) || Math.atan2(a[1], a[0]) - Math.atan2(b[1], b[0]));
})();

/**
 * 從 start 開始找 count 個空格。taken：已經有固定節點的格子（"cx,cy"）。
 * exact：第一個節點可以直接放在 start（只要那格本身沒人），不必和鄰居隔一格——使用者指定了這一格。
 * skipStart：start 本身不能放（「放到某個節點旁邊」時 start 是那個節點）。
 */
export function freeCells(start: Cell, count: number, taken: ReadonlySet<string>, opts: { exact?: boolean; skipStart?: boolean } = {}): Cell[] {
  const used = new Set(taken);
  if (opts.skipStart) used.add(key(start.cx, start.cy));
  const roomy = (cx: number, cy: number) => {
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (used.has(key(cx + dx, cy + dy))) return false;
    return true;
  };
  const out: Cell[] = [];
  if (opts.exact && !opts.skipStart && count > 0 && !used.has(key(start.cx, start.cy))) {
    out.push({ ...start });
    used.add(key(start.cx, start.cy));
  }
  for (const [dx, dy] of OFFSETS) {
    if (out.length >= count) break;
    const cx = start.cx + dx;
    const cy = start.cy + dy;
    if (!roomy(cx, cy)) continue;
    out.push({ cx, cy });
    used.add(key(cx, cy));
  }
  return out;
}

export const cellKey = key;

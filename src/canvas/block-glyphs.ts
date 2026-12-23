/**
 * 問題、原因節點中央的「?」「!」：方塊風格的折角圖形（白色本體＋往右下錯開的陰影），比字型畫的符號清楚。
 * 圖形在 12×14 的格子裡定義（筆畫粗 2.2、折角 1.1；問號上面的 U 形彎鉤佔六成的高度），畫的時候縮放到節點大小。
 */

type Poly = [number, number][];

const W = 12;
const H = 14;
/** 筆畫粗細與折角 */
const T = 2.2;
const C = 1.1;
/** 問號右邊彎下來的底、柄的底、方點的頂、左邊短鉤的底 */
const Y1 = 8.6;
const Y2 = 10.7;
const Y3 = 11.8;
const Y4 = 5.2;
const L = W / 2 - T / 2;
const R = W / 2 + T / 2;

/** 問號：上橫、右邊直下、往中間折、直立的柄；下面一個方點 */
const QUESTION: Poly[] = [
  [
    [0, C],
    [C, 0],
    [W - C, 0],
    [W, C],
    [W, Y1 - C],
    [W - C, Y1],
    [R, Y1],
    [R, Y2],
    [L, Y2],
    [L, Y1 - T],
    [W - T, Y1 - T],
    [W - T, T],
    [T, T],
    [T, Y4],
    [0, Y4],
  ],
  [
    [L, Y3],
    [R, Y3],
    [R, H],
    [L, H],
  ],
];

/** 驚嘆號：上面折角的直條，下面一個方點 */
const EXCLAIM: Poly[] = [
  [
    [L, C],
    [L + C, 0],
    [R - C, 0],
    [R, C],
    [R, Y2],
    [L, Y2],
  ],
  [
    [L, Y3],
    [R, Y3],
    [R, H],
    [L, H],
  ],
];

const SHAPES: Record<string, Poly[]> = { "?": QUESTION, "!": EXCLAIM };

/** 這個符號有沒有方塊圖形（沒有的照舊用字型畫） */
export const hasBlockGlyph = (g: string) => g in SHAPES;

function trace(ctx: CanvasRenderingContext2D, polys: Poly[], ox: number, oy: number, s: number) {
  ctx.beginPath();
  for (const p of polys) {
    ctx.moveTo(ox + p[0][0] * s, oy + p[0][1] * s);
    for (let i = 1; i < p.length; i++) ctx.lineTo(ox + p[i][0] * s, oy + p[i][1] * s);
    ctx.closePath();
  }
}

/**
 * 以 (x, y) 為中心畫方塊符號，高度 h。fill 是本體顏色、shadow 是陰影顏色（往右下錯開）。
 */
export function drawBlockGlyph(ctx: CanvasRenderingContext2D, g: string, x: number, y: number, h: number, fill: string, shadow: string): void {
  const polys = SHAPES[g];
  if (!polys) return;
  const s = h / H;
  const ox = x - (W * s) / 2;
  const oy = y - (H * s) / 2;
  const d = Math.max(0.6, s * 0.9);
  ctx.fillStyle = shadow;
  trace(ctx, polys, ox + d, oy + d, s);
  ctx.fill();
  ctx.fillStyle = fill;
  trace(ctx, polys, ox, oy, s);
  ctx.fill();
}

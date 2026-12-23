/** 節點預設色盤（沒有指定顏色的節點依序取用）。 */
export const PALETTE = ["#00e5ff", "#00ff9d", "#ff3ea5", "#ffc14d", "#5c8aff", "#b06bff"];

/** 面板上可以選的節點顏色。 */
export const NODE_COLORS = ["#00e5ff", "#00ff9d", "#ff3ea5", "#ffc14d", "#5c8aff", "#b06bff", "#ff6b3d", "#e8fbff"];

/** "rgba(r,g,b," 的前半段：每一格要轉上萬次，先記起來 */
const rgbaHead = new Map<string, string>();

export function hexA(hex: string, a: number): string {
  let head = rgbaHead.get(hex);
  if (!head) {
    head = `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},`;
    rgbaHead.set(hex, head);
  }
  return head + a + ")";
}

const darkened = new Map<string, string>();

/** 辦公模式下把亮色壓暗（×0.66），在淺色背景上才看得清楚。 */
export function col(hex: string, light: boolean): string {
  if (!light) return hex;
  let out = darkened.get(hex);
  if (!out) {
    out = "#" + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.66).toString(16).padStart(2, "0")).join("");
    darkened.set(hex, out);
  }
  return out;
}

/** 節點實際使用的顏色：沒有指定時依流水號從色盤取。 */
export function nodeColor(n: { color: string | null; seq: number }): string {
  return n.color ?? PALETTE[(n.seq - 1 + PALETTE.length) % PALETTE.length];
}

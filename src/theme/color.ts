/** 顏色小工具：一律使用 #rrggbb。 */

export const isHex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);

export function rgbOf(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

const toHex = (c: number[]) => "#" + c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");

/** a 和 b 依比例混合：k=0 是 a，k=1 是 b */
export function mix(a: string, b: string, k: number): string {
  const x = rgbOf(a);
  const y = rgbOf(b);
  return toHex(x.map((v, i) => v + (y[i] - v) * k));
}

/** CSS 用的 "r, g, b"（搭配 rgba(var(--x-rgb), 0.5)） */
/** 顏色偏紅：色相在紅色附近（紅橘到粉紅，20° 以下或 325° 以上）而且夠鮮豔（灰色、很淡的顏色不算） */
export function isReddish(hex: string): boolean {
  const [r, g, b] = rgbOf(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (max === 0 || d / max < 0.35) return false;
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  return h < 20 || h > 325;
}

export const triplet = (hex: string) => rgbOf(hex).join(", ");

export const rgba = (hex: string, a: number) => `rgba(${triplet(hex)}, ${a})`;

/** 亮度（0–1），用來判斷深淺 */
export function luminance(hex: string): number {
  const [r, g, b] = rgbOf(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

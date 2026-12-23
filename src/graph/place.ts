/** 把多選的節點移到指定位置：排成以目標為中心的方陣，每個點都在格子中心、彼此隔一格（和「固定全部」一樣不會疊在一起）。 */
import { GRID } from "../core/constants";

const STEP = GRID * 2;

/**
 * n 個位置：列數取 ceil(√n)，由左上往右下排。center 要是格子中心；
 * 欄（列）數是偶數時中心落在兩格中間，偏移剛好是一格，所以每個點仍在格子中心。
 */
export function gridSpots(n: number, center: { x: number; y: number }): { x: number; y: number }[] {
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < n; i++) {
    const c = i % cols;
    const r = Math.floor(i / cols);
    out.push({ x: center.x + (c - (cols - 1) / 2) * STEP, y: center.y + (r - (rows - 1) / 2) * STEP });
  }
  return out;
}

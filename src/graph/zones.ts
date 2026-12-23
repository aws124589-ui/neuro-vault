/** 5×5 區塊的座標計算（區塊邊長 ZONE = 5 × GRID）。 */
import { GRID, ZONE } from "../core/constants";
import type { Zone } from "../data/types";

const mod = (a: number, n: number) => ((a % n) + n) % n;

export const zoneKey = (bx: number, by: number) => `${bx},${by}`;

export function blockOf(wx: number, wy: number): { bx: number; by: number } {
  return { bx: Math.floor(wx / ZONE), by: Math.floor(wy / ZONE) };
}

/** 是否點在區塊正中央那一格（點這一格才會打開區塊上色選單）。 */
export function isCenterCell(wx: number, wy: number): boolean {
  return mod(Math.floor(wx / GRID), 5) === 2 && mod(Math.floor(wy / GRID), 5) === 2;
}

export function zonesToMap(zones: Zone[]): Map<string, string> {
  return new Map(zones.map((z) => [zoneKey(z.bx, z.by), z.color]));
}

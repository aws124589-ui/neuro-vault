import { describe, expect, it } from "vitest";
import { GRID } from "../core/constants";
import { gridSpots } from "./place";

const onCell = (v: number) => (((v - GRID / 2) % GRID) + GRID) % GRID === 0;

describe("移到指定位置的方陣", () => {
  it("每個點都在格子中心、彼此隔一格，整體以目標為中心", () => {
    const c = { x: GRID * 10 + GRID / 2, y: GRID * 3 + GRID / 2 };
    for (const n of [1, 2, 4, 5, 9, 10]) {
      const s = gridSpots(n, c);
      expect(s).toHaveLength(n);
      expect(s.every((p) => onCell(p.x) && onCell(p.y))).toBe(true);
      expect(new Set(s.map((p) => `${p.x},${p.y}`)).size).toBe(n);
      for (const a of s) for (const b of s) if (a !== b) expect(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))).toBeGreaterThanOrEqual(GRID * 2);
    }
    expect(gridSpots(1, c)).toEqual([c]);
    const four = gridSpots(4, c);
    expect((four[0].x + four[3].x) / 2).toBe(c.x);
    expect((four[0].y + four[3].y) / 2).toBe(c.y);
  });
});

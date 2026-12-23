import { describe, expect, it } from "vitest";
import { blockOf, cellOf, formatCoord } from "./coords";

describe("座標", () => {
  it("以格子為單位，負數往下取整（和固定格子相同）", () => {
    expect(formatCoord(1240.4, -380.6)).toBe("X 28 · Y -9");
    expect(formatCoord(0, 43.9)).toBe("X 0 · Y 0");
    expect(blockOf(219)).toBe(0);
    expect(blockOf(220)).toBe(1);
    expect(blockOf(-1)).toBe(-1);
    expect(cellOf(43)).toBe(0);
    expect(cellOf(44)).toBe(1);
    expect(cellOf(-1)).toBe(-1);
  });
});

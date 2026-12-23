import { describe, expect, it } from "vitest";
import { chatNodeSpots } from "./chat-nodes";

describe("chatNodeSpots", () => {
  it("空分頁以重心為中心排成格子", () => {
    const s = chatNodeSpots([], 4, { x: 0, y: 0 });
    expect(s).toHaveLength(4);
    // 4 個排成 3 欄 2 列，中心在重心附近
    const cx = s.reduce((a, p) => a + p.x, 0) / s.length;
    expect(Math.abs(cx)).toBeLessThan(170);
    expect(new Set(s.map((p) => `${p.x},${p.y}`)).size).toBe(4);
  });
  it("已有節點時排在下方、一列最多 8 個", () => {
    const s = chatNodeSpots([{ x: 100, y: 50 }, { x: -20, y: 300 }], 20, { x: 0, y: 0 });
    expect(Math.min(...s.map((p) => p.y))).toBeGreaterThan(300);
    expect(Math.min(...s.map((p) => p.x))).toBe(-20);
    expect(new Set(s.map((p) => p.y)).size).toBe(4);
    expect(new Set(chatNodeSpots([], 100, { x: 0, y: 0 }).map((p) => p.x)).size).toBe(8);
  });
});

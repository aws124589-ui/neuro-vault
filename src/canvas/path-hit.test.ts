import { describe, expect, it } from "vitest";
import { pathSegmentAt, segDist } from "./path-hit";

describe("path-hit", () => {
  it("點到線段的距離（超出端點時量到端點）", () => {
    expect(segDist({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(3);
    expect(segDist({ x: 13, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(5);
  });

  it("挑最近且在容許距離內的線段，缺少的節點略過", () => {
    const pts = [{ x: 0, y: 0 }, { x: 100, y: 0 }, null, { x: 100, y: 100 }];
    expect(pathSegmentAt({ x: 50, y: 4 }, pts, 8)).toBe(0);
    expect(pathSegmentAt({ x: 50, y: 20 }, pts, 8)).toBe(-1);
    expect(pathSegmentAt({ x: 100, y: 50 }, pts, 8)).toBe(-1);
  });
});

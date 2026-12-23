import { describe, expect, it } from "vitest";
import { Z_MAX, Z_MIN, centerOn, fitBox, toScreen, toWorld, zoomAt } from "./camera";

describe("camera", () => {
  const cam = { x: 100, y: 50, z: 2 };

  it("fitBox 讓整個範圍看得到（上方留給分頁列），最多放大到 100%", () => {
    const c = fitBox({ x0: 0, y0: 0, x1: 2000, y1: 1000 }, 1000, 800, 50, 100, 60);
    expect(c.z).toBeCloseTo(0.45);
    const tl = toScreen(c, 0, 0);
    const br = toScreen(c, 2000, 1000);
    expect(tl.x).toBeCloseTo(50);
    expect(br.x).toBeCloseTo(950);
    expect(tl.y).toBeGreaterThanOrEqual(100);
    expect(toScreen(c, 2000, 1000).y).toBeLessThanOrEqual(740);
    expect(fitBox({ x0: 0, y0: 0, x1: 10, y1: 10 }, 1000, 800).z).toBe(1);
    expect(fitBox({ x0: 0, y0: 0, x1: 1e6, y1: 10 }, 1000, 800).z).toBe(Z_MIN);
    // 放不下時對齊左上
    const big = fitBox({ x0: 100, y0: 200, x1: 100, y1: 1e5 }, 1000, 800, 50, 100, 60);
    expect(toScreen(big, 100, 200).y).toBeCloseTo(150);
  });

  it("toWorld 與 toScreen 互為反函數", () => {
    const w = toWorld(cam, 300, 250);
    expect(w).toEqual({ x: 100, y: 100 });
    expect(toScreen(cam, w.x, w.y)).toEqual({ x: 300, y: 250 });
  });

  it("zoomAt 讓游標底下的世界座標保持不動", () => {
    const before = toWorld(cam, 400, 300);
    const next = zoomAt(cam, 400, 300, 1.5);
    const after = toWorld(next, 400, 300);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
    expect(next.z).toBe(1.5);
  });

  it("zoomAt 把縮放限制在範圍內", () => {
    expect(zoomAt(cam, 0, 0, 100).z).toBe(Z_MAX);
    expect(zoomAt(cam, 0, 0, 0.01).z).toBe(Z_MIN);
  });

  it("centerOn 把指定的世界座標放到可視區域中央", () => {
    const next = centerOn(cam, 10, 20, 800, 600);
    expect(toScreen(next, 10, 20)).toEqual({ x: 400, y: 300 });
  });
});

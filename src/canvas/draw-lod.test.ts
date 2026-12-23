import { describe, expect, it } from "vitest";
import { DENSE_COUNT, DENSE_ZOOM, lodFor } from "./draw-graph";

describe("lodFor", () => {
  it("節點少時不論縮放都保留特效", () => {
    expect(lodFor(0.3, DENSE_COUNT).dense).toBe(false);
    expect(lodFor(1, 50)).toEqual({ dense: false, labels: true, meta: true, shadow: true });
  });
  it("節點多又縮小時進入 dense，省掉文字陰影；名稱小於 7 px 不畫", () => {
    const l = lodFor(0.3, 2672);
    expect(l.dense).toBe(true);
    expect(l.shadow).toBe(false);
    expect(l.labels).toBe(false);
    expect(l.meta).toBe(false);
    expect(lodFor(0.59, 2672).labels).toBe(true);
  });
  it("放大到門檻以上就恢復完整細節", () => {
    expect(lodFor(DENSE_ZOOM, 2672).dense).toBe(false);
    expect(lodFor(0.8, 2672)).toEqual({ dense: false, labels: true, meta: true, shadow: true });
  });
  it("字太小時不畫名稱", () => {
    expect(lodFor(0.2, 10).labels).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { freeCells } from "./free-cells";

const gap = (a: { cx: number; cy: number }, b: { cx: number; cy: number }) => Math.max(Math.abs(a.cx - b.cx), Math.abs(a.cy - b.cy));

describe("移動節點的空格", () => {
  it("指定的格子沒人時第一個直接放上去，其他的往外找、彼此隔一格", () => {
    const out = freeCells({ cx: 5, cy: 5 }, 4, new Set(), { exact: true });
    expect(out[0]).toEqual({ cx: 5, cy: 5 });
    for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) expect(gap(out[i], out[j])).toBeGreaterThanOrEqual(2);
  });

  it("指定的格子有人時換最近的空格，和固定的節點隔一格", () => {
    const [c] = freeCells({ cx: 0, cy: 0 }, 1, new Set(["0,0"]), { exact: true });
    expect(gap(c, { cx: 0, cy: 0 })).toBe(2);
  });

  it("放到某個節點旁邊：不放在它那一格，也不貼著它", () => {
    const out = freeCells({ cx: 3, cy: 3 }, 2, new Set(), { skipStart: true });
    expect(out).toHaveLength(2);
    for (const c of out) expect(gap(c, { cx: 3, cy: 3 })).toBe(2);
  });
});

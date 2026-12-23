import { describe, expect, it } from "vitest";
import { HEAVY_PAGE_BYTES, pagesIn, parsePageRange, PICTURE_AVG_BYTES, picturePages, scanPages, SLOW_PAGES, slowScan } from "./read";

describe("頁數範圍", () => {
  it("空白是全部頁，單頁、範圍、到最後一頁、逗號分隔", () => {
    expect(parsePageRange("  ")).toBeNull();
    expect(parsePageRange("10-30")).toEqual([[10, 30]]);
    expect(parsePageRange("1-5, 8，20-")).toEqual([[1, 5], [8, 8], [20, null]]);
    expect(parsePageRange("3～5、7")).toEqual([[3, 5], [7, 7]]);
  });

  it("寫法不對", () => {
    for (const s of ["a", "5-3", "0", "-5", "1--2", "1.5"]) expect(parsePageRange(s)).toBe("bad");
  });

  it("範圍裡的頁（超過總頁數的略過）", () => {
    expect(pagesIn(null, 3)).toEqual([1, 2, 3]);
    expect(pagesIn([[2, 3], [9, null]], 10)).toEqual([2, 3, 9, 10]);
    expect(pagesIn([[20, null]], 10)).toEqual([]);
  });
});

describe("掃描版 PDF", () => {
  const src = (ns: number[]) => ({ kind: "text" as const, units: ns.map((n) => ({ loc_kind: "page" as const, n, text: "" })), pageCount: 50, mime: "application/pdf", scanned: true });

  it("要轉圖片的頁：0 是全部，有限制時取前面幾頁", () => {
    expect(scanPages(src([3, 4, 5]), 0)).toEqual({ all: [3, 4, 5], pages: [3, 4, 5] });
    expect(scanPages(src([3, 4, 5]), 2).pages).toEqual([3, 4]);
  });

  it("以圖片為主的頁：檔案平均每頁很大時，字很少的頁", () => {
    const units = [
      { loc_kind: "page" as const, n: 1, text: "標題" },
      { loc_kind: "page" as const, n: 2, text: "內文".repeat(150) },
      { loc_kind: "page" as const, n: 3, text: "  " },
    ];
    expect(picturePages(units, PICTURE_AVG_BYTES * 3, 3)).toEqual([1, 3]);
    expect(picturePages(units, PICTURE_AVG_BYTES * 3 - 1, 3)).toEqual([]);
    expect(picturePages(units, 0, 0)).toEqual([]);
  });

  it("頁數多，或檔案大（平均每頁很大）且頁數不少時提醒可能很慢", () => {
    expect(slowScan(1_000_000, 100, SLOW_PAGES)).toBe(true);
    expect(slowScan(1_000_000, 100, SLOW_PAGES - 1)).toBe(false);
    expect(slowScan(HEAVY_PAGE_BYTES * 10, 10, 8)).toBe(true);
    expect(slowScan(HEAVY_PAGE_BYTES * 10, 10, 7)).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { findQuote } from "./pdf-find";

describe("findQuote", () => {
  it("跨片段比對，忽略空白與引號", () => {
    const items = ["前言。烤箱溫", " 升高 5% 將使", "蛋糕高度減少 1.2 公分。"];
    expect(findQuote(items, "「烤箱溫升高 5%將使蛋糕高度減少」")).toEqual([
      { item: 0, from: 3, to: 6 },
      { item: 1, from: 1, to: 9 },
      { item: 2, from: 0, to: 6 },
    ]);
  });

  it("PDF 用康熙部首字元（⾃、⼀）時也對得上", () => {
    expect(findQuote(["烘焙重點是⾃製的蛋糕「草莓", "⼀", "號」"], "自製的蛋糕「草莓一號」")).toEqual([
      { item: 0, from: 5, to: 13 },
      { item: 1, from: 0, to: 1 },
      { item: 2, from: 0, to: 1 },
    ]);
  });

  it("找不到或太短時回傳空陣列", () => {
    expect(findQuote(["甲乙丙丁戊"], "庚辛壬癸")).toEqual([]);
    expect(findQuote(["甲乙丙丁戊"], "甲乙")).toEqual([]);
  });
});

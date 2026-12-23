import { describe, expect, it } from "vitest";
import { GLYPHS, glyphHtml, splitGlyphs } from "./glyphs";

describe("線條圖示", () => {
  it("把登記過的 emoji 切出來，連同後面的變體選擇符", () => {
    expect(splitGlyphs("📌 固定")).toEqual([{ glyph: "📌" }, " 固定"]);
    expect(splitGlyphs("前往 ⚙️ 設定")).toEqual(["前往 ", { glyph: "⚙" }, " 設定"]);
    expect(splitGlyphs("⚡⚡")).toEqual([{ glyph: "⚡" }, { glyph: "⚡" }]);
  });

  it("沒登記的 emoji 與一般文字不動", () => {
    expect(splitGlyphs("🍰 蛋糕 → 完成 ✕")).toEqual(["🍰 蛋糕 → 完成 ✕"]);
    expect(splitGlyphs("")).toEqual([]);
  });

  it("圖示用文字色畫，有意義的顏色交給主題變數", () => {
    expect(glyphHtml("📚")).toMatch(/^<svg class="gi" viewBox="0 0 24 24"/);
    expect(glyphHtml("⚠")).toContain('class="gi gi-am"');
    expect(glyphHtml("🍰")).toBe("🍰");
    // 不寫死顏色：顏色一律來自 currentColor 或主題變數
    for (const g of Object.values(GLYPHS)) expect(g.d).not.toMatch(/#[0-9a-f]{3,6}|rgb|fill="/i);
  });
});

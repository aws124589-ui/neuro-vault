import { describe, expect, it } from "vitest";
import { clip, extractFile, filesBudget, splitBudget } from "./file-text";

describe("附檔的字數預算", () => {
  it("約上下文長度的 45%，有上下限；線上模型用 32K 估算", () => {
    expect(filesBudget(8192)).toBe(3686);
    expect(filesBudget(1024)).toBe(1500);
    expect(filesBudget(200000)).toBe(40000);
    expect(filesBudget(null)).toBe(Math.floor(32768 * 0.45));
  });

  it("平均分；短的用不完的額度留給其他檔案", () => {
    expect(splitBudget([100, 5000, 5000], 3000)).toEqual([100, 1450, 1450]);
    expect(splitBudget([10, 20], 3000)).toEqual([10, 20]);
    expect(splitBudget([], 3000)).toEqual([]);
    const s = splitBudget([4000, 4000, 4000], 3000);
    expect(s.reduce((a, b) => a + b)).toBeLessThanOrEqual(3000);
  });

  it("截斷時加上 …", () => {
    expect(clip("abcdef", 3)).toBe("abc…");
    expect(clip("abc", 3)).toBe("abc");
  });
});

describe("讀出檔案的文字", () => {
  it("文字檔直接讀出", async () => {
    const f = await extractFile("筆記.md", new TextEncoder().encode("# 標題\n內容").buffer);
    expect(f).toEqual({ text: "# 標題\n內容", images: [] });
  });

  it("不支援的格式給出錯誤", async () => {
    await expect(extractFile("舊檔.doc", new ArrayBuffer(4))).rejects.toThrow();
  });
});

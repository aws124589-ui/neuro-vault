import { describe, expect, it } from "vitest";
import { addHighlight, countIn, findInSource, removeHighlight } from "./highlight";

describe("螢光筆：反白的文字對回原文", () => {
  it("中間夾著 Markdown 符號、換行也對得到", () => {
    const src = "用**全蛋打發**做的蛋糕\n口感鬆軟";
    expect(findInSource(src, "用全蛋", 0)).toEqual({ start: 0, end: 5 });
    expect(addHighlight(src, "蛋糕 口感", 0)).toBe("用**全蛋打發**做的==蛋糕\n口感==鬆軟");
  });
  it("反白跨過粗體的邊界：擴大到整個粗體時，符號一起包進去", () => {
    const src = "用**全蛋打發**做的蛋糕";
    expect(addHighlight(src, "全蛋打發做的", 0, { lead: true })).toBe("用==**全蛋打發**做的==蛋糕");
    expect(addHighlight(src, "用全蛋打發", 0, { trail: true })).toBe("==用**全蛋打發**==做的蛋糕");
    // 整段在粗體裡面：符號留在外面
    expect(addHighlight(src, "全蛋", 0)).toBe("用**==全蛋==打發**做的蛋糕");
  });
  it("同樣的字出現好幾次：標第 nth 個", () => {
    expect(addHighlight("蛋糕、蛋糕、蛋糕", "蛋糕", 1)).toBe("蛋糕、==蛋糕==、蛋糕");
    expect(addHighlight("蛋糕", "蛋糕", 1)).toBeNull();
  });
  it("前後的空白不算進標記", () => {
    expect(addHighlight("甲 乙 丙", " 乙 ", 0)).toBe("甲 ==乙== 丙");
  });
  it("緊貼著 = 時不標（會變成 ===）", () => {
    expect(addHighlight("a=b", "b", 0)).toBeNull();
  });
  it("拿掉第 nth 個內容相同的標記，裡面的粗體保留", () => {
    expect(removeHighlight("==甲==、==**甲**==", "甲", 1)).toBe("==甲==、**甲**");
    expect(removeHighlight("==甲==", "乙", 0)).toBeNull();
  });
  it("countIn 算不重疊的次數", () => {
    expect(countIn("aaaa", "aa")).toBe(2);
    expect(countIn("abc", "")).toBe(0);
  });
});

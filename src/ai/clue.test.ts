import { describe, expect, it } from "vitest";
import { buildJudgePrompt, parseReview, parseVerdict } from "./clue";

describe("線索推理：解析 AI 的結果", () => {
  it("成立的判斷", () => {
    const v = parseVerdict({ related: true, confidence: 0.82, title: "🔍 願望清單決定首週", finding: "兩者都取決於上架前的曝光。", why: "曝光帶動兩者" });
    expect(v).toEqual({ related: true, obvious: false, confidence: 0.82, title: "願望清單決定首週", finding: "兩者都取決於上架前的曝光。", why: "曝光帶動兩者" });
  });
  it("信心寫成百分比、字串 true 也接受；缺標題或內容視為不成立", () => {
    expect(parseVerdict({ related: "true", confidence: 75, title: "t", finding: "f" }).confidence).toBe(0.75);
    expect(parseVerdict({ related: true, confidence: 0.9, title: "", finding: "f" }).related).toBe(false);
    expect(parseVerdict({ related: false }).related).toBe(false);
    expect(parseVerdict(null).related).toBe(false);
    // 顯而易見的關聯不算發現
    expect(parseVerdict({ related: true, obvious: true, confidence: 0.9, title: "t", finding: "f" }).related).toBe(false);
    expect(parseVerdict({ related: true, confidence: "x", title: "t", finding: "f" }).confidence).toBe(0);
  });
  it("review：只留認得的編號，去掉重複，大小寫不拘", () => {
    expect(parseReview({ ids: ["n-03", "N-01", "N-03", "N-99", 5] }, new Set(["N-01", "N-03"]))).toEqual(["N-03", "N-01"]);
    expect(parseReview({}, new Set(["N-01"]))).toEqual([]);
  });
});

describe("線索推理：提示詞", () => {
  const a = { label: "N-01", title: "甲", body: "甲的內容" };
  const b = { label: "N-02", title: "乙", body: "" };
  it("帶入兩則筆記與圖上的位置", () => {
    const m = buildJudgePrompt(a, b, { common: ["丙"], path: ["甲", "丙", "乙"] });
    expect(m[1].content).toContain("N-01｜甲");
    expect(m[1].content).toContain("丙");
    expect(m[1].content).toContain("甲 → 丙 → 乙");
  });
  it("不同群時說明沒有路徑", () => {
    const m = buildJudgePrompt(a, b, { common: [], path: null });
    expect(m[1].content).toContain("沒有任何路徑");
  });
});

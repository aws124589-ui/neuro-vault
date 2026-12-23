import { describe, expect, it } from "vitest";
import { branchStarts, buildEvolvePrompt, parseIdeas, pickFar, pickIdeas, usesIdea } from "./evolve";

describe("演化資料的聯想實驗", () => {
  it("分岔：只看 @節點 後面標題的第一個字，候選要夠可能、不是標點，不重複", () => {
    const tk = (token: string, alts: [string, number][] = [[token, -0.01]]) => ({ token, alts });
    const tokens = [tk("@"), tk("節點"), tk(" "), tk("貓", [["貓", -0.2], ["狗", -1.2], ["鳥", -4], ["「", -0.9]]), tk("咪"), tk("｜"), tk("說明"), tk("\n"), tk("@"), tk("節點"), tk(" 狗", [[" 狗", -0.1], [" 兔", -2]])];
    expect(branchStarts(tokens)).toEqual(["兔"]);
    expect(branchStarts(tokens.slice(0, 7))).toEqual(["狗"]);
  });
  it("遠親：跳過最像的、取有點像的，已連結的不算", () => {
    const o = (id: string, x: number) => ({ id, vec: [x, Math.sqrt(1 - x * x)] });
    const others = [o("a", 0.99), o("b", 0.95), o("c", 0.9), o("d", 0.7), o("e", 0.5), o("f", 0.3), o("g", 0.1), o("h", 0), o("i", -0.2), o("j", -0.5)];
    expect(pickFar([1, 0], others, () => false).map((x) => x.id)).toEqual(["b", "c"]);
    expect(pickFar([1, 0], others, (id) => id === "b").map((x) => x.id)).toEqual(["c", "d"]);
    expect(pickFar([1, 0], others.slice(0, 3), () => false)).toEqual([]);
  });
  it("收斂：去掉和既有筆記太像的，挑彼此最不像的", () => {
    const ideas = ["A", "A2", "B", "C"];
    const vecs = { ideas: [[1, 0], [0.99, 0.14], [0, 1], [0.95, 0.31]], existing: [[0.95, 0.31]] };
    expect(pickIdeas(ideas, 2, [], vecs)[0]).toBe("B");
    expect(pickIdeas(ideas, 4, [], vecs)).not.toContain("C");
    expect(pickIdeas(["貓咪", "量子", "貓"], 5, ["貓咪飲食"])).toEqual(["量子"]);
  });
  it("點子解析、採用判斷、提示詞帶上提示", () => {
    expect(parseIdeas({ ideas: [" 甲 ", "甲", "", "乙"] }, 5)).toEqual(["甲", "乙"]);
    expect(parseIdeas(null, 5)).toEqual([]);
    expect(usesIdea("量子糾纏", ["量子"])).toBe(true);
    expect(usesIdea("貓", ["量子"])).toBe(false);
    const u = buildEvolvePrompt({ label: "N-01", title: "根", body: "" }, [], 3, undefined, { far: [{ label: "N-09", title: "遠" }], ideas: ["點子"], branch: ["乙"] })[1].content;
    expect(u).toContain("N-09｜遠");
    expect(u).toContain("點子");
    expect(u).toContain("「乙」");
    expect(buildEvolvePrompt({ label: "N-01", title: "根", body: "" }, [], 3)[1].content).not.toContain("「乙」");
  });
});

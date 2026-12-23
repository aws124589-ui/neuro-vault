import { describe, expect, it } from "vitest";
import { buildAnswerPrompt, buildOutlinePrompt, buildQuestionsPrompt, clampBoost, cleanAnswer, composeBoosted, parseQuestions, usableItems } from "./boost";

const refs = [{ label: "N-02", title: "麵粉", body: "低筋麵粉做蛋糕" }];

describe("增強補齊", () => {
  it("強度限制在 1～10，看不懂時用預設 3", () => {
    expect(clampBoost(0)).toBe(1);
    expect(clampBoost(12)).toBe(10);
    expect(clampBoost("4")).toBe(4);
    expect(clampBoost("x")).toBe(3);
  });

  it("出題：帶標題、內文、參考節點與題數", () => {
    const [sys, user] = buildQuestionsPrompt("蛋糕", "烤蛋糕", refs, "linked", 4);
    expect(sys.content).toContain("questions");
    expect(user.content).toContain("蛋糕");
    expect(user.content).toContain("烤蛋糕");
    expect(user.content).toContain("N-02｜麵粉｜低筋麵粉做蛋糕");
    expect(user.content).toContain("4 個問題");
  });

  it("解析題目：去掉編號與重複，最多 n 題；也接受直接給陣列或物件", () => {
    expect(parseQuestions({ questions: ["1. 為什麼？", "為什麼？", " ", "怎麼做？", "多久？"] }, 2)).toEqual(["為什麼？", "怎麼做？"]);
    expect(parseQuestions(["- 甲？", "乙？"], 5)).toEqual(["甲？", "乙？"]);
    expect(parseQuestions({ questions: [{ q: "丙？" }, { question: "丁？" }] }, 5)).toEqual(["丙？", "丁？"]);
    expect(parseQuestions("亂七八糟", 3)).toEqual([]);
  });

  it("回答：問題放進去、告訴模型答不出來時輸出的標記；答不出來的回傳 null", () => {
    const [, user] = buildAnswerPrompt("蛋糕", "", [], "none", "為什麼要過篩？");
    expect(user.content).toContain("為什麼要過篩？");
    expect(user.content).toContain("（無法回答）");
    expect(cleanAnswer("（無法回答）")).toBeNull();
    expect(cleanAnswer("無法回答。")).toBeNull();
    expect(cleanAnswer("  ")).toBeNull();
    expect(cleanAnswer("**過篩**可以讓麵粉蓬鬆。")).toBe("過篩可以讓麵粉蓬鬆。");
  });

  it("整合：只送有勾選、有答案的題目；原文放第一段、不交給 AI 改寫", () => {
    const items = [
      { q: "甲？", a: "答甲", on: true },
      { q: "乙？", a: null, on: true },
      { q: "丙？", a: "答丙", on: false },
    ];
    expect(usableItems(items).map((x) => x.q)).toEqual(["甲？"]);
    const [, user] = buildOutlinePrompt("蛋糕", "原文", usableItems(items));
    expect(user.content).toContain("1. 問：甲？\n答：答甲");
    expect(user.content).not.toContain("丙？");
    expect(composeBoosted("  原文\n", "## 【做法】\n- 先過篩")).toBe("原文\n\n【做法】\n・先過篩");
    expect(composeBoosted("", "【做法】")).toBe("【做法】");
    expect(composeBoosted("原文", "  ")).toBe("原文");
  });
});

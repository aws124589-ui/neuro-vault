import { describe, expect, it } from "vitest";
import { GROWS, glyphOf, isFaded, isStruck, retypeFrom, statusOf } from "./problem";

describe("問題解決的節點狀態", () => {
  it("不認得或不屬於這種類型的狀態當成預設", () => {
    expect(statusOf({ type: "question", status: "solved" })).toBe("solved");
    expect(statusOf({ type: "question", status: "failed" })).toBe(null);
    expect(statusOf({ type: "question", status: "未來的狀態" })).toBe(null);
    expect(statusOf({ type: "note", status: "doing" })).toBe(null);
    expect(statusOf({ type: "solution" })).toBe(null);
  });

  it("符號、變淡、刪除線跟著狀態", () => {
    expect(glyphOf({ type: "question" })).toBe("?");
    expect(glyphOf({ type: "question", status: "solved" })).toBe("✓");
    expect(glyphOf({ type: "cause" })).toBe("!");
    expect(glyphOf({ type: "note" })).toBe(null);
    expect(isFaded({ type: "question", status: "dropped" })).toBe(true);
    expect(isFaded({ type: "solution", status: "failed" })).toBe(true);
    expect(isFaded({ type: "question", status: "solved" })).toBe(false);
    expect(isStruck({ type: "solution", status: "failed" })).toBe(true);
    expect(isStruck({ type: "question", status: "dropped" })).toBe(false);
  });

  it("問題可以長出子問題、原因、解法；一般筆記沒有額外選項", () => {
    expect(GROWS.question.map((g) => g.rel)).toEqual(["sub_of", "cause_of", "solves"]);
    expect(GROWS.note).toBeUndefined();
  });

  it("改關係類型時依兩端的類型決定起點", () => {
    const q = { id: "q", type: "question" };
    const c = { id: "c", type: "cause" };
    const s = { id: "s", type: "solution" };
    expect(retypeFrom("cause_of", q, c)).toBe("c");
    expect(retypeFrom("cause_of", c, q)).toBe("c");
    expect(retypeFrom("solves", q, s)).toBe("s");
    // 判斷不出來：沿用目前的方向
    expect(retypeFrom("sub_of", q, { id: "q2", type: "question" })).toBe("q");
    expect(retypeFrom("cause_of", c, { id: "c2", type: "cause" })).toBe("c");
  });
});

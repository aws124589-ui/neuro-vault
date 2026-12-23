import { describe, expect, it } from "vitest";
import { findMentions, mentionMatcher, mentionedBy } from "./mentions";

const targets = [
  { id: "ai", title: "AI" },
  { id: "dl", title: "深度學習" },
  { id: "dl2", title: "深度學習模型" },
  { id: "one", title: "X" },
  { id: "self", title: "本節點" },
];

describe("findMentions", () => {
  it("找出其他節點的標題，不分大小寫，長的優先", () => {
    const hits = findMentions("ai 與深度學習模型、深度學習", targets, "self");
    expect(hits.map((h) => [h.text, h.id])).toEqual([
      ["ai", "ai"],
      ["深度學習模型", "dl2"],
      ["深度學習", "dl"],
    ]);
    expect(hits[1].index).toBe(4);
  });

  it("忽略自己、一個字的標題", () => {
    expect(findMentions("本節點 X", targets, "self")).toEqual([]);
  });

  it("標題裡有正規表示式的特殊字元也沒問題", () => {
    expect(findMentions("學 C++ 很好", [{ id: "c", title: "C++" }], null)).toEqual([{ index: 2, text: "C++", id: "c" }]);
  });
});

describe("mentionMatcher", () => {
  it("沒有可以參照的標題時是 null；符合的文字對回節點 id（不分大小寫）", () => {
    expect(mentionMatcher([{ id: "one", title: "X" }], null)).toBeNull();
    const mm = mentionMatcher(targets, "self")!;
    expect("看 Ai 的書".match(mm.re)).toEqual(["Ai"]);
    expect(mm.idOf("Ai")).toBe("ai");
  });
});

describe("mentionedBy", () => {
  const nodes = [
    { id: "a", body: "談到深度學習的發展", type: "note" },
    { id: "b", body: "和這個無關", type: "note" },
    { id: "c", body: "print('深度學習')", type: "code" },
    { id: "dl", body: "深度學習自己", type: "note" },
  ];
  it("列出內文提到這個標題的其他節點，略過自己與 skip 的", () => {
    expect(mentionedBy({ id: "dl", title: "深度學習" }, nodes, (n) => n.type === "code").map((n) => n.id)).toEqual(["a"]);
  });
  it("標題不到 2 個字不算", () => {
    expect(mentionedBy({ id: "x", title: "深" }, nodes)).toEqual([]);
  });
});

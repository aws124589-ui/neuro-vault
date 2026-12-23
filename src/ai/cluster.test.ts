import { describe, expect, it } from "vitest";
import { SUB_MIN, assignBatches, buildAssignPrompt, buildClusterPrompt, buildNamePrompt, canSplit, listBudget, parseAssign, pickSample, subRange } from "./cluster";

const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `id${i}`, label: `T-${String(i + 1).padStart(2, "0")}`, title: `對話標題 ${i + 1}`, body: "內文".repeat(30) }));

describe("節點很多時的 AI 分群", () => {
  it("清單字數依上下文長度，有上下限", () => {
    expect(listBudget(8192)).toBe(4096);
    expect(listBudget(1000)).toBe(1500);
    expect(listBudget(131072)).toBe(20000);
  });
  it("放得下就全部當樣本；放不下時平均間隔地挑", () => {
    const few = mk(5);
    expect(pickSample(few, 4096)).toEqual(few);
    const many = mk(2672);
    const s = pickSample(many, 4096);
    expect(s.length).toBeLessThan(many.length);
    expect(s.length).toBeGreaterThanOrEqual(24);
    expect(new Set(s.map((n) => n.id)).size).toBe(s.length);
    // 平均分布：最後一個樣本在後段
    expect(Number(s[s.length - 1].id.slice(2))).toBeGreaterThan(2400);
  });
  it("分批：每批不超過字數、全部節點都分到且只出現一次", () => {
    const nodes = mk(500);
    const b = assignBatches(nodes, 1500);
    expect(b.length).toBeGreaterThan(1);
    expect(b.flat().map((n) => n.id)).toEqual(nodes.map((n) => n.id));
  });
  it("歸群的提示詞列出群的號碼與節點；解析時 0、超出範圍、不認得的都丟掉", () => {
    const nodes = mk(4);
    const m = buildAssignPrompt([{ name: "工作" }, { name: "生活" }], nodes);
    expect(m[1].content).toContain("1. 工作");
    expect(m[1].content).toContain("2. 生活");
    expect(m[1].content).toContain("T-01｜對話標題 1｜");
    const got = parseAssign({ a: { "T-01": 2, "T-02": 0, "T-03": 5, "X-99": 1, "t-04": "1" } }, nodes, 2);
    expect([...got]).toEqual([
      ["id0", 1],
      ["id3", 0],
    ]);
    // 也接受沒有包在 a 裡
    expect([...parseAssign({ "T-02": 1 }, nodes, 2)]).toEqual([["id1", 0]]);
  });
});

describe("編號容錯與群名", () => {
  it("模型把 T-77 寫成 N-77 時，號碼唯一就認得", async () => {
    const { parseClusters, parseNames } = await import("./cluster");
    const nodes = [
      { id: "a", label: "T-77", title: "甲", body: "" },
      { id: "b", label: "T-78", title: "乙", body: "" },
    ];
    expect(parseClusters({ groups: [{ name: "群", ids: ["N-77", "N-78", "N-99"] }] }, nodes)).toEqual([{ name: "群", ids: ["a", "b"] }]);
    // 同一個號碼有兩個節點（N-05 與 T-05）時不猜
    const mixed = [
      { id: "n5", label: "N-05", title: "", body: "" },
      { id: "t5", label: "T-05", title: "", body: "" },
    ];
    expect(parseClusters({ groups: [{ name: "群", ids: ["C-05"] }] }, mixed)).toEqual([]);
    expect(parseNames({ names: ["工作", " "] }, 3)).toEqual(["工作", "#2", "#3"]);
  });
});

describe("二層分群", () => {
  it("夠大的群才細分，子群數 2～6", () => {
    expect(canSplit(SUB_MIN - 1)).toBe(false);
    expect(canSplit(SUB_MIN)).toBe(true);
    expect(subRange(8)).toEqual({ min: 2, max: 2 });
    expect(subRange(20)).toEqual({ min: 2, max: 5 });
    expect(subRange(500)).toEqual({ min: 2, max: 6 });
  });
  it("提示詞帶上大群的名稱與子群範圍", () => {
    const sys = buildClusterPrompt(mk(20), 0, { name: "宇宙與相對論", min: 2, max: 5 })[0].content;
    expect(sys).toContain("宇宙與相對論");
    expect(sys).toContain("2～5");
    expect(buildNamePrompt([["a"], ["b"]], "宇宙與相對論")[0].content).toContain("宇宙與相對論");
    expect(buildNamePrompt([["a"], ["b"]])[0].content).not.toContain("宇宙與相對論");
  });
});

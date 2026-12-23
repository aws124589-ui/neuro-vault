import { describe, expect, it } from "vitest";
import { type ClueNode, candidates, importance, shortestPath } from "./clues";

const n = (id: string, title = id, body = ""): ClueNode => ({ id, title, body });

// 兩群：甲群 a-b-c-d 一條鏈＋a-c；乙群 x-y；另外 z 孤立
const nodes = ["a", "b", "c", "d", "x", "y", "z"].map((id) => n(id));
const links: [string, string][] = [["a", "b"], ["b", "c"], ["c", "d"], ["a", "c"], ["x", "y"]];
const ids = nodes.map((x) => x.id);

describe("重要度", () => {
  it("連結多、是橋的節點比較重要；孤立的最低", () => {
    const w = importance(ids, links);
    expect(w.get("c")!).toBeGreaterThan(w.get("d")!);
    expect(w.get("c")!).toBeGreaterThan(w.get("x")!);
    expect(w.get("z")).toBe(0);
  });
});

describe("候選的節點對", () => {
  const w = importance(ids, links);
  it("不列已經連著的；有共同鄰居的排前面；不同群也會列入", () => {
    const cs = candidates(nodes, links, { from: ["a"], maxHops: 3, limit: 20, weight: w });
    const pairs = cs.map((c) => [c.a, c.b].sort().join(""));
    expect(pairs).not.toContain("ab");
    expect(pairs).not.toContain("ac");
    expect(pairs).toContain("ad");
    expect(pairs).toContain("ax");
    const ad = cs.find((c) => c.b === "d")!;
    expect(ad.common).toEqual(["c"]);
    expect(ad.hops).toBe(2);
    expect(cs.find((c) => c.b === "x")!.hops).toBe(Infinity);
    expect(cs[0].b).toBe("d");
  });

  it("同一對只出現一次；skip 的略過；數量有上限", () => {
    const cs = candidates(nodes, links, { from: ["a", "d"], maxHops: 3, limit: 50, weight: w, skip: (a, b) => [a, b].includes("z") });
    const keys = cs.map((c) => [c.a, c.b].sort().join(""));
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.some((k) => k.includes("z"))).toBe(false);
    expect(candidates(nodes, links, { from: ["a"], maxHops: 3, limit: 2, weight: w }).length).toBe(2);
  });

  it("用字相近的節點加分", () => {
    const ns = [n("p", "願望清單轉化率"), n("q", "願望清單數據分析"), n("r", "插件沙箱")];
    const cs = candidates(ns, [], { from: ["p"], maxHops: 3, limit: 5, weight: new Map() });
    expect(cs[0].b).toBe("q");
    expect(cs[0].similar).toBeGreaterThan(0);
  });
});

describe("最短路徑", () => {
  it("找出經過的節點；不相連時是 null", () => {
    expect(shortestPath(ids, links, "a", "d")).toEqual(["a", "c", "d"]);
    expect(shortestPath(ids, links, "a", "x")).toBeNull();
  });
});

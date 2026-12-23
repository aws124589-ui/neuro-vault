import { describe, expect, it } from "vitest";
import { DraftLayer, placeNear } from "./drafts";

describe("placeNear", () => {
  it("找到和既有點保持距離的位置", () => {
    const taken = [{ x: 0, y: 0 }, { x: 150, y: 0 }, { x: -150, y: 0 }];
    const p = placeNear({ x: 0, y: 0 }, taken, 0);
    for (const q of taken) expect(Math.hypot(q.x - p.x, q.y - p.y)).toBeGreaterThanOrEqual(100);
    expect(Math.hypot(p.x, p.y)).toBeLessThanOrEqual(220);
  });
});

describe("DraftLayer", () => {
  const pos: Record<string, { x: number; y: number }> = { a: { x: 0, y: 0 }, b: { x: 400, y: 0 } };
  const layer = () => new DraftLayer((id) => pos[id] ?? null, () => Object.values(pos));

  it("草稿放在依據節點的附近，並可以點到", () => {
    const d = layer();
    const n = d.addNode({ key: "k", title: "結論", body: "", basis: ["a", "b"] }, 0, { x: 999, y: 999 });
    expect(Math.hypot(n.x - 200, n.y)).toBeLessThanOrEqual(220);
    expect(d.hit({ x: n.x + 5, y: n.y })).toBe("k");
    expect(d.hit({ x: n.x + 60, y: n.y })).toBeNull();
  });

  it("移除草稿時一併移除連到它的草稿連結", () => {
    const d = layer();
    d.addNode({ key: "k", title: "結論", body: "", basis: ["a"] }, 0, { x: 0, y: 0 });
    d.addLink({ a: { kind: "draft", key: "k" }, b: { kind: "node", id: "a" }, why: "依據" }, 0);
    d.addLink({ a: { kind: "node", id: "a" }, b: { kind: "node", id: "b" }, why: "新關聯" }, 0);
    d.remove(["k"]);
    expect(d.nodes).toHaveLength(0);
    expect(d.edges.map((e) => e.why)).toEqual(["新關聯"]);
  });
});

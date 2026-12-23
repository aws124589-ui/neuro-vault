import { describe, expect, it } from "vitest";
import { DX, DY, fishboneLayout, growSpot, problemTree, treeLayout } from "./problem-layout";

// 問題 q：原因 c1（更細的原因 c11、c12）、原因 c2、子問題 q2（原因 c3）、解法 s1、s2；z 只是相關，不算
const rels = [
  { from: "s1", to: "q", type: "solves" },
  { from: "c1", to: "q", type: "cause_of" },
  { from: "c11", to: "c1", type: "cause_of" },
  { from: "c12", to: "c1", type: "cause_of" },
  { from: "c2", to: "q", type: "cause_of" },
  { from: "q2", to: "q", type: "sub_of" },
  { from: "c3", to: "q2", type: "cause_of" },
  { from: "s2", to: "q", type: "solves" },
  { from: "z", to: "q", type: "related" },
];

/** 任兩個節點左右至少差 DX 格、或上下至少差 DY 格 */
function apart(m: Map<string, [number, number]>) {
  const v = [...m.values()];
  for (let i = 0; i < v.length; i++)
    for (let j = i + 1; j < v.length; j++) expect(Math.abs(v[i][0] - v[j][0]) >= DX || Math.abs(v[i][1] - v[j][1]) >= DY).toBe(true);
}

describe("problemTree", () => {
  it("依原因、子問題、解法排序，只走有方向的問題關係，有環也停得下來", () => {
    const kids = problemTree("q", [...rels, { from: "q", to: "c11", type: "cause_of" }]);
    expect(kids.get("q")!.map((k) => k.id)).toEqual(["c1", "c2", "q2", "s1", "s2"]);
    expect(kids.get("c1")!.map((k) => k.id)).toEqual(["c11", "c12"]);
    expect(kids.get("c11")).toEqual([]); // q 已經走過，不會再當 c11 的子節點
    expect(kids.has("z")).toBe(false);
  });
});

describe("treeLayout", () => {
  it("問題在最上面、子節點往下一層，彼此不重疊", () => {
    const m = treeLayout("q", rels);
    expect(m.get("q")).toEqual([0, 0]);
    expect(m.get("c1")![1]).toBe(DY);
    expect(m.get("c11")![1]).toBe(DY * 2);
    expect(m.has("z")).toBe(false);
    expect(m.size).toBe(9);
    apart(m);
    // 父節點在子節點的正中間
    expect(m.get("c1")![0]).toBe((m.get("c11")![0] + m.get("c12")![0]) / 2);
    for (const [x, y] of m.values()) expect(Number.isInteger(x) && Number.isInteger(y)).toBe(true);
  });
});

describe("fishboneLayout", () => {
  it("原因在魚頭左邊上下交錯，解法在右邊，彼此不重疊", () => {
    const m = fishboneLayout("q", rels);
    expect(m.get("q")).toEqual([0, 0]);
    // 第一根骨頭在上、第二根在下
    expect(m.get("c1")![1]).toBeLessThan(0);
    expect(m.get("c2")![1]).toBeGreaterThan(0);
    // 骨頭都在左邊，更細的原因和骨頭同一側
    for (const id of ["c1", "c11", "c12", "c2", "q2", "c3"]) expect(m.get(id)![0]).toBeLessThan(0);
    expect(Math.sign(m.get("c11")![1])).toBe(Math.sign(m.get("c1")![1]));
    // 骨頭的節點貼著水平線，更細的原因往外
    expect(Math.abs(m.get("c1")![1])).toBe(DY);
    expect(Math.abs(m.get("c12")![1])).toBeGreaterThan(DY);
    // 子問題當第三根骨頭（上面、往左一欄），它的原因跟著
    expect(m.get("q2")![0]).toBeLessThan(m.get("c1")![0]);
    expect(Math.sign(m.get("c3")![1])).toBe(Math.sign(m.get("q2")![1]));
    for (const id of ["s1", "s2"]) expect(m.get(id)![0]).toBeGreaterThan(0);
    expect(m.size).toBe(9);
    apart(m);
  });

  it("只有一個問題時只有魚頭", () => {
    expect([...fishboneLayout("q", []).entries()]).toEqual([["q", [0, 0]]]);
  });
});

describe("growSpot", () => {
  it("沒有方向時放在父節點下面", () => {
    expect(growSpot([0, 0], [], null)).toEqual([0, DY]);
  });

  it("往偏好的方向放，避開已經固定的節點", () => {
    expect(growSpot([0, 0], [], [-1, 0])).toEqual([-DX, 0]);
    const taken: [number, number][] = [[0, 0], [0, DY]];
    const p = growSpot([0, 0], taken, null);
    for (const [x, y] of taken) expect(Math.abs(p[0] - x) >= DX || Math.abs(p[1] - y) >= DY).toBe(true);
    expect(p[1]).toBe(DY); // 下面那一列還有空位
  });
});

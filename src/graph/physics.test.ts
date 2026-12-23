import { describe, expect, it } from "vitest";
import type { Node, Relation } from "../data/types";
import { Graph } from "./model";
import { step } from "./physics";

const node = (id: string, x: number, y: number): Node => ({
  id, tab_id: "t", seq: 0, type: "note", title: id, body: "", color: null, x, y, pinned: false,
  created_by: "human", ai_model: null, confidence: null, created_at: 0, updated_at: 0,
});
const rel = (a: string, b: string): Relation => ({
  id: a + "-" + b, tab_id: "t", from_id: a, to_id: b, type: "related", note: "", created_by: "human",
  ai_model: null, confidence: null, created_at: 0, updated_at: 0,
});

/** 固定亂數，讓測試結果穩定 */
function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
}

/** 和測試分頁相同的結構：5 群，群內串成鏈並有一個中心，另有幾條跨群連結；一開始全擠在一起 */
function clustered(): Graph {
  const r = rng(3);
  const sizes = [9, 9, 9, 9, 10];
  const nodes: Node[] = [];
  const rels: Relation[] = [];
  sizes.forEach((n, g) => {
    for (let i = 0; i < n; i++) {
      nodes.push(node(`g${g}n${i}`, r() * 200 - 100, r() * 200 - 100));
      if (i > 0) rels.push(rel(`g${g}n${i === 1 ? 0 : i - 1}`, `g${g}n${i}`));
    }
    rels.push(rel(`g${g}n0`, `g${g}n2`));
  });
  rels.push(rel("g0n1", "g1n0"), rel("g1n6", "g0n0"), rel("g2n1", "g0n8"));
  const g = new Graph();
  g.load(nodes, rels, { x: 0, y: 0 }, 0);
  return g;
}

function settle(g: Graph, steps: number) {
  for (const n of g.nodes) n.rr = [10, 12.5, 15, 18][n.tier];
  for (let i = 0; i < steps; i++) step(g, i * 16);
}

/** 重疊：圓圈加上一部分標籤空間都碰在一起（距離的計算和排列相同：水平 1.6 倍、垂直 1.25 倍） */
function overlaps(g: Graph, gap = 16): number {
  let c = 0;
  for (let i = 0; i < g.nodes.length; i++)
    for (let j = i + 1; j < g.nodes.length; j++) {
      const a = g.nodes[i];
      const b = g.nodes[j];
      const d = Math.hypot((a.x - b.x) / 1.6, (a.y - b.y) / 1.25);
      if (d < a.rr + b.rr + gap) c++;
    }
  return c;
}

/** 連結數和離中心距離的等級相關（負值：連結越多越靠中心） */
function spearman(g: Graph): number {
  const ns = g.nodes.map((n) => ({ deg: n.deg, r: Math.hypot(n.x - g.anchor.x, n.y - g.anchor.y) }));
  const rank = (vals: number[]) => {
    const idx = vals.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
    const out = new Array(vals.length);
    for (let i = 0; i < idx.length; ) {
      let j = i;
      while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
      for (let k = i; k <= j; k++) out[idx[k][1]] = (i + j) / 2;
      i = j + 1;
    }
    return out as number[];
  };
  const a = rank(ns.map((n) => n.deg));
  const b = rank(ns.map((n) => n.r));
  const m = (a.length - 1) / 2;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - m) * (b[i] - m);
    da += (a[i] - m) ** 2;
    db += (b[i] - m) ** 2;
  }
  return num / Math.sqrt(da * db);
}

describe("力導向排列", () => {
  it("擠在一起的節點會散開，而且連結越多越靠中心", () => {
    const g = clustered();
    const before = overlaps(g);
    settle(g, 900);
    const after = overlaps(g, 30);
    const rho = spearman(g);
    const hub = g.nodes.reduce((a, b) => (b.deg > a.deg ? b : a));
    console.log(JSON.stringify({ before, after, rho: rho.toFixed(2), hubR: Math.round(Math.hypot(hub.x, hub.y)) }));
    expect(before).toBeGreaterThan(100);
    expect(after).toBe(0);
    expect(rho).toBeLessThan(-0.5);
  });

  it("沒有連結的節點在外圍", () => {
    const g = clustered();
    g.load([...g.nodes.map((n) => n.data), node("lone1", 0, 0), node("lone2", 5, 5)], g.links.map((l) => l.data), { x: 0, y: 0 }, 0);
    settle(g, 900);
    const rOf = (id: string) => Math.hypot(g.get(id)!.x, g.get(id)!.y);
    const linked = g.nodes.filter((n) => n.deg > 0).map((n) => Math.hypot(n.x, n.y));
    const median = linked.sort((a, b) => a - b)[Math.floor(linked.length / 2)];
    expect(rOf("lone1")).toBeGreaterThan(median);
    expect(rOf("lone2")).toBeGreaterThan(median);
  });

  it("300 個節點每一步的計算量不大", () => {
    const r = rng(9);
    const nodes = Array.from({ length: 300 }, (_, i) => node(`n${i}`, r() * 2000 - 1000, r() * 2000 - 1000));
    const rels = Array.from({ length: 360 }, (_, i) => rel(`n${Math.floor(r() * 300)}`, `n${(i * 7) % 300}`)).filter((x) => x.from_id !== x.to_id);
    const g = new Graph();
    g.load(nodes, rels, { x: 0, y: 0 }, 0);
    settle(g, 200);
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) step(g, i * 16);
    const ms = (performance.now() - t0) / 200;
    console.log(`300 節點：每步 ${ms.toFixed(3)} ms`);
    expect(ms).toBeLessThan(4);
  });
});

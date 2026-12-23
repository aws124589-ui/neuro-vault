import { describe, expect, it } from "vitest";
import type { Node, Relation } from "../data/types";
import { Graph, SPREAD_MS, spreadDelays } from "./model";
import { step } from "./physics";

function node(id: string, x: number, y: number, pinned = false): Node {
  return {
    id, tab_id: "t", seq: 1, type: "note", title: id, body: "", color: null, x, y, pinned,
    created_by: "human", ai_model: null, confidence: null, created_at: 0, updated_at: 0,
  };
}
function rel(id: string, from_id: string, to_id: string): Relation {
  return {
    id, tab_id: "t", from_id, to_id, type: "related", note: "", created_by: "human",
    ai_model: null, confidence: null, created_at: 0, updated_at: 0,
  };
}

describe("Graph", () => {
  it("載入時略過指向不存在節點的關係，並計算連結數", () => {
    const g = new Graph();
    g.load([node("a", 0, 0), node("b", 10, 0)], [rel("r1", "a", "b"), rel("r2", "a", "ghost")], { x: 0, y: 0 });
    expect(g.links).toHaveLength(1);
    expect(g.get("a")!.deg).toBe(1);
    expect(g.linkBetween("b", "a")!.data.id).toBe("r1");
  });

  it("刪除節點會一併移除它的連結", () => {
    const g = new Graph();
    g.load([node("a", 0, 0), node("b", 10, 0)], [rel("r1", "a", "b")], { x: 0, y: 0 });
    g.removeNode("b");
    expect(g.links).toHaveLength(0);
    expect(g.get("a")!.deg).toBe(0);
  });

  it("固定的節點不受力，會回到自己的格子", () => {
    const g = new Graph();
    g.load([node("a", 100, 100, true), node("b", 101, 100)], [], { x: 0, y: 0 }, 0);
    g.get("a")!.x = 150;
    for (let i = 0; i < 60; i++) step(g, 1000 + i * 16);
    const a = g.get("a")!;
    const b = g.get("b")!;
    expect(a.x).toBeCloseTo(100, 1);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(10); // b 被推開，a 不動
  });

  it("restore 保留還在的節點物件，補回被刪的節點與連結", () => {
    const g = new Graph();
    const a = node("a", 0, 0);
    const b = node("b", 10, 0);
    g.load([a, b], [rel("r1", "a", "b")], { x: 0, y: 0 });
    const keep = g.get("a");
    g.removeNode("b");
    g.restore([{ ...a, title: "舊標題" }, b], [rel("r1", "a", "b")]);
    expect(g.get("a")).toBe(keep);
    expect(g.get("a")!.data.title).toBe("舊標題");
    expect(g.get("b")).toBeDefined();
    expect(g.get("a")!.deg).toBe(1);
  });

  it("上色區塊裡的節點不會跑進不同色的相鄰區塊", () => {
    const g = new Graph();
    // 重心在很右邊，節點本來會被拉出區塊 0,0
    g.load([node("a", 180, 110)], [], { x: 2000, y: 110 }, 0);
    g.zones = new Map([["0,0", "#00e5ff"]]);
    for (let i = 0; i < 600; i++) step(g, 1000 + i * 16);
    expect(g.get("a")!.x).toBeLessThanOrEqual(220 - 26);
  });

  it("只回報移動過的未固定節點位置，回報後視為已存檔", () => {
    const g = new Graph();
    g.load([node("a", 0, 0), node("b", 0, 0, true)], [], { x: 0, y: 0 });
    g.get("a")!.x = 20;
    g.get("b")!.x = 20;
    expect(g.takeMovedPositions()).toEqual([["a", 20, 0]]);
    expect(g.takeMovedPositions()).toEqual([]);
  });
});

describe("進入分頁時從中心擴散出現", () => {
  it("越靠近中心越早出現，最外圈晚 SPREAD_MS", () => {
    const d = spreadDelays([node("c", 0, 0), node("a", 100, 0), node("b", -100, 0), node("m", 0, 50), node("n", 0, -50)]);
    expect(d[0]).toBe(0);
    expect(d[1]).toBe(SPREAD_MS);
    expect(d[2]).toBe(SPREAD_MS);
    expect(d[3]).toBe(SPREAD_MS / 2);
    expect(spreadDelays([node("x", 5, 5)])).toEqual([0]);
    expect(spreadDelays([])).toEqual([]);
  });
});

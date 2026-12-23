import { describe, expect, it } from "vitest";
import { computeTiers, computeRings, DEFAULT_TIER_CUTS, sanitizeTierCuts, setTierCuts, tierName } from "./tiers";

const node = (id: string) => ({ id });
const rel = (from_id: string, to_id: string) => ({ from_id, to_id });

describe("computeTiers", () => {
  it("計算連結數，沒有連結的節點等級為 0", () => {
    const t = computeTiers([node("a"), node("b"), node("c")], [rel("a", "b")]);
    expect(t.get("a")!.deg).toBe(1);
    expect(t.get("c")).toEqual({ deg: 0, tier: 0 });
  });

  /** 每個節點連結數都不同：ni 有 n - i 條（連到不存在的節點也算自己的連結數） */
  const ladder = (n: number) => {
    const ns = Array.from({ length: n }, (_, i) => node(`n${i}`));
    return { ns, rs: ns.flatMap((x, i) => Array.from({ length: n - i }, () => rel(x.id, "ghost"))) };
  };

  it("依分位分成前 5%／15%／25%，跟節點數一起變多", () => {
    const { ns, rs } = ladder(100);
    const t = computeTiers(ns, rs);
    const count = (k: number) => [...t.values()].filter((x) => x.tier === k).length;
    expect([count(3), count(2), count(1), count(0)]).toEqual([5, 10, 10, 75]);
    expect([t.get("n4")!.tier, t.get("n5")!.tier, t.get("n15")!.tier, t.get("n25")!.tier]).toEqual([3, 2, 1, 0]);
    // 沒有連結的節點不算進總數
    const more = [...ns, ...Array.from({ length: 300 }, (_, i) => node(`lone${i}`))];
    expect(computeTiers(more, rs).get("n5")!.tier).toBe(2);
  });

  it("連結數相同的一定同級；大家一樣多時沒有人特別突出", () => {
    const ns = [node("hub"), ...Array.from({ length: 30 }, (_, i) => node(`n${i}`))];
    const t = computeTiers(ns, ns.slice(1).map((n) => rel("hub", n.id)));
    expect(t.get("hub")).toEqual({ deg: 30, tier: 3 });
    expect(new Set(ns.slice(1).map((n) => t.get(n.id)!.tier))).toEqual(new Set([0]));
  });

  it("自訂分位：兩層 3%／10%；名稱跟著換；不合法的用預設", () => {
    const { ns, rs } = ladder(100);
    setTierCuts([3, 10]);
    try {
      const t = computeTiers(ns, rs);
      expect([t.get("n2")!.tier, t.get("n3")!.tier, t.get("n9")!.tier, t.get("n10")!.tier]).toEqual([3, 2, 2, 0]);
      expect([tierName(3), tierName(2), tierName(1)]).toEqual(["TOP3%", "TOP10%", ""]);
    } finally {
      setTierCuts(DEFAULT_TIER_CUTS);
    }
    for (const bad of [[10, 5], [1, 2, 3, 4], [0], [5, 101]]) expect(sanitizeTierCuts(bad)).toEqual(DEFAULT_TIER_CUTS);
    expect(sanitizeTierCuts([8])).toEqual([8]);
  });

  it("忽略指向不存在節點的關係", () => {
    const t = computeTiers([node("a")], [rel("a", "ghost")]);
    expect(t.get("a")!.deg).toBe(1);
    expect(t.has("ghost")).toBe(false);
  });
});

describe("computeRings", () => {
  it("連結最多的在中心，同分取平均，沒有連結的在最外圈", () => {
    const r = computeRings(new Map([["hub", 5], ["a", 2], ["b", 2], ["leaf", 1], ["lone", 0]]));
    expect(r.get("hub")).toBe(0);
    expect(r.get("a")).toBeCloseTo(0.45, 5);
    expect(r.get("a")).toBe(r.get("b"));
    expect(r.get("leaf")).toBeCloseTo(0.9);
    expect(r.get("lone")).toBe(1);
  });
});

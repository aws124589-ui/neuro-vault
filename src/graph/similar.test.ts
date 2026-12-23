import { describe, expect, it } from "vitest";
import { normalize } from "./kmeans";
import { neighbors, pickPairs } from "./similar";

const v = (...x: number[]) => normalize(x);

describe("向量連結", () => {
  const vecs = [v(1, 0, 0), v(0.95, 0.1, 0), v(0.9, 0.2, 0), v(0, 1, 0), v(0, 0.97, 0.1), v(0, 0, 1)];
  it("每個節點最像的鄰居由高到低", async () => {
    const nb = await neighbors(vecs, 3);
    expect(nb![0][0].j).toBe(1);
    expect(nb![3][0].j).toBe(4);
    expect(nb![0].map((x) => x.s)).toEqual([...nb![0].map((x) => x.s)].sort((a, b) => b - a));
  });
  it("依門檻與每個節點的上限挑選，已經有連結的不算", async () => {
    const nb = (await neighbors(vecs, 5))!;
    const all = pickPairs(nb, 10, 0.9);
    expect(all.map((p) => `${p.a}-${p.b}`).sort()).toEqual(["0-1", "0-2", "1-2", "3-4"]);
    // 每個最多 1 條：最像的 0-1 先連，0 和 1 就滿了
    const one = pickPairs(nb, 1, 0.9);
    expect(one.map((p) => `${p.a}-${p.b}`)).toEqual(expect.arrayContaining(["0-1", "3-4"]));
    expect(one.length).toBe(2);
    expect(pickPairs(nb, 10, 0.9, (a, b) => a === 3 && b === 4).some((p) => p.a === 3)).toBe(false);
  });
  it("中止時回傳 null", async () => {
    expect(await neighbors(vecs, 3, () => false, 1)).toBeNull();
  });
});

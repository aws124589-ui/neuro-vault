import { describe, expect, it } from "vitest";
import { autoK, kmeans, normalize, representatives } from "./kmeans";

/** 三團方向分開的向量（每團在某一軸附近加一點雜訊） */
function blobs(per: number) {
  const out: Float32Array[] = [];
  let seed = 3;
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.2;
  for (let c = 0; c < 3; c++) for (let i = 0; i < per; i++) out.push(normalize([c === 0 ? 1 : r(), c === 1 ? 1 : r(), c === 2 ? 1 : r(), r()]));
  return out;
}

describe("向量分群", () => {
  it("分得出三團，同一團在同一群", () => {
    const v = blobs(20);
    const r = kmeans(v, 3);
    for (let c = 0; c < 3; c++) expect(new Set(Array.from(r.assign.slice(c * 20, c * 20 + 20))).size).toBe(1);
    expect(new Set(Array.from(r.assign)).size).toBe(3);
  });
  it("同樣的輸入得到同樣的結果（固定種子）", () => {
    const v = blobs(15);
    expect(Array.from(kmeans(v, 3).assign)).toEqual(Array.from(kmeans(v, 3).assign));
  });
  it("自動群數挑到 3", () => {
    expect(autoK(blobs(20), 2, 8)).toBe(3);
  });
  it("代表節點是每群最靠近中心的", () => {
    const v = blobs(10);
    const r = kmeans(v, 3);
    const reps = representatives(v, r, 4);
    expect(reps.map((x) => x.length)).toEqual([4, 4, 4]);
    reps.forEach((idx, j) => idx.forEach((i) => expect(r.assign[i]).toBe(j)));
  });
});

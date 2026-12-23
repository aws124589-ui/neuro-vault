import { describe, expect, it } from "vitest";
import { nearestTo, pickInDirection, pickRandom } from "./navigate";

const p = (id: string, x: number, y: number) => ({ id, x, y });
const center = p("c", 0, 0);
const nodes = [center, p("right", 100, 0), p("farRight", 300, 0), p("up", 0, -80), p("diag", 100, 90), p("left", -50, 5)];

describe("pickInDirection", () => {
  it("挑前方最近、偏移最小的節點", () => {
    expect(pickInDirection(nodes, center, "right")?.id).toBe("right");
    expect(pickInDirection(nodes, center, "up")?.id).toBe("up");
    expect(pickInDirection(nodes, center, "left")?.id).toBe("left");
  });

  it("側向偏移太大就不算前方", () => {
    const only = [center, p("side", 5, 100)];
    expect(pickInDirection(only, center, "right")).toBeUndefined();
  });

  it("前方沒有節點時回傳 undefined", () => {
    expect(pickInDirection([center, p("a", -10, 0)], center, "right")).toBeUndefined();
  });
});

describe("nearestTo", () => {
  it("回傳最近的節點", () => {
    expect(nearestTo(nodes, { x: 95, y: 10 })?.id).toBe("right");
    expect(nearestTo([], { x: 0, y: 0 })).toBeUndefined();
  });
});

describe("pickRandom", () => {
  const list = [p("a", 0, 0), p("b", 0, 0), p("c", 0, 0)];
  it("避開目前節點與最近去過的", () => {
    expect(pickRandom(list, "a", ["b"], () => 0)?.id).toBe("c");
  });
  it("全部都去過時從全部裡挑", () => {
    expect(pickRandom(list, "a", ["b", "c"], () => 0.99)?.id).toBe("c");
  });
  it("沒有其他節點時回傳 undefined", () => {
    expect(pickRandom([p("a", 0, 0)], "a", [])).toBeUndefined();
  });
});

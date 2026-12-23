import { describe, expect, it } from "vitest";
import { GRID } from "../core/constants";
import { layoutPins } from "./pin-all";
import { blockOf, isCenterCell } from "./zones";

describe("layoutPins", () => {
  it("固定到格子中心，而且彼此至少隔一格", () => {
    const nodes = [
      { id: "a", x: 10, y: 10, deg: 2, pinned: false },
      { id: "b", x: 12, y: 14, deg: 1, pinned: false },
      { id: "c", x: 15, y: 9, deg: 0, pinned: false },
    ];
    const out = layoutPins(nodes);
    expect(out.get("a")).toEqual({ x: GRID / 2, y: GRID / 2 }); // 連結最多的先佔原位
    const spots = [...out.values()];
    for (const p of spots) {
      expect(Math.abs((p.x - GRID / 2) % GRID)).toBe(0);
      expect(Math.abs((p.y - GRID / 2) % GRID)).toBe(0);
    }
    for (let i = 0; i < spots.length; i++)
      for (let j = i + 1; j < spots.length; j++) {
        const cells = Math.max(Math.abs(spots[i].x - spots[j].x), Math.abs(spots[i].y - spots[j].y)) / GRID;
        expect(cells).toBeGreaterThanOrEqual(2);
      }
  });

  it("已固定的節點不動，而且會被避開", () => {
    const out = layoutPins([
      { id: "p", x: GRID / 2, y: GRID / 2, deg: 0, pinned: true },
      { id: "a", x: 20, y: 20, deg: 0, pinned: false },
    ]);
    expect(out.has("p")).toBe(false);
    expect(out.get("a")).not.toEqual({ x: GRID / 2, y: GRID / 2 });
  });

  it("已固定的節點位置差一點點（浮點誤差）也照樣避開隔壁格", () => {
    // 格子中心是 n.5 格，以前用 round 判斷格子，154 和 153.9 會被算成不同格
    for (const px of [GRID * 3 + GRID / 2, GRID * 3 + GRID / 2 - 0.1, GRID * 3 + GRID / 2 + 0.1]) {
      const out = layoutPins([
        { id: "p", x: px, y: GRID * 2 + GRID / 2, deg: 0, pinned: true },
        { id: "a", x: px + 30, y: GRID * 2 + GRID / 2 - 30, deg: 0, pinned: false },
      ]);
      const a = out.get("a")!;
      const cells = Math.max(Math.abs(a.x - (GRID * 3 + GRID / 2)), Math.abs(a.y - (GRID * 2 + GRID / 2))) / GRID;
      expect(cells).toBeGreaterThanOrEqual(2);
    }
  });
});

describe("zones", () => {
  it("區塊座標與中心格判定", () => {
    expect(blockOf(-1, 250)).toEqual({ bx: -1, by: 1 });
    expect(isCenterCell(GRID * 2 + 1, GRID * 2 + 1)).toBe(true);
    expect(isCenterCell(GRID * 2 - 220 + 1, GRID * 7 + 1)).toBe(true); // 負座標也對
    expect(isCenterCell(GRID + 1, GRID * 2 + 1)).toBe(false);
  });
});

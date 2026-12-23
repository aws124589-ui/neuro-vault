import { describe, expect, it } from "vitest";
import type { TabContent } from "../data/types";
import { HISTORY_LIMIT, History } from "./history";

const snap = (n: number): TabContent => ({ nodes: [], relations: [], zones: [{ bx: n, by: 0, color: "#000000" }], sources: [], attachments: [], citations: [] });

describe("History", () => {
  it("復原後可以重做，重做後可以再復原", () => {
    const h = new History();
    h.record("t", "改色", snap(1));
    const u = h.undo("t", snap(2))!;
    expect(u.label).toBe("改色");
    expect(u.snap).toEqual(snap(1));
    const r = h.redo("t", snap(1))!;
    expect(r.snap).toEqual(snap(2));
    expect(h.undo("t", snap(2))!.snap).toEqual(snap(1));
  });

  it("新的修改會清掉重做紀錄", () => {
    const h = new History();
    h.record("t", "a", snap(1));
    h.undo("t", snap(2));
    h.record("t", "b", snap(1));
    expect(h.redo("t", snap(3))).toBeUndefined();
  });

  it("每個分頁各自獨立，而且有數量上限", () => {
    const h = new History();
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) h.record("t", `#${i}`, snap(i));
    h.record("u", "other", snap(99));
    let count = 0;
    while (h.undo("t", snap(0))) count++;
    expect(count).toBe(HISTORY_LIMIT);
    expect(h.undo("u", snap(0))!.label).toBe("other");
  });

  it("clear 之後沒有紀錄", () => {
    const h = new History();
    h.record("t", "a", snap(1));
    h.clear("t");
    expect(h.undo("t", snap(2))).toBeUndefined();
  });
});

describe("peek", () => {
  it("看最近一個復原點但不取出", () => {
    const h = new History();
    const snap = { nodes: [], relations: [], zones: [], sources: [], attachments: [], citations: [] };
    expect(h.peek("t")).toBeUndefined();
    h.record("t", "甲", snap);
    h.record("t", "乙", snap);
    expect(h.peek("t")?.label).toBe("乙");
    expect(h.peek("t")?.label).toBe("乙");
    h.undo("t", snap);
    expect(h.peek("t")?.label).toBe("甲");
  });
});

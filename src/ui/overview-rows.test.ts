import { describe, expect, it } from "vitest";
import { type OverviewRow, NO_COND, condOn, filterRows, matchCond, preview, rowsToText, sortRows } from "./overview-rows";

const row = (seq: number, title: string, body: string, deg = 0): OverviewRow => ({
  id: `n${seq}`, seq, label: `N-${String(seq).padStart(2, "0")}`, title, body, color: "#fff", hue: "#00e5ff", deg,
  pinned: false, active: false, byAi: false,
  type: "note", createdAt: seq, updatedAt: seq, links: [], cites: 0,
});
const rows = [row(1, "含水量", "含水量受烤溫影響", 3), row(2, "Apple", "", 5), row(3, "", "只有內文的節點很長很長", 1), row(4, "烤溫", "烤箱過熱", 3)];

describe("總覽清單", () => {
  it("篩選：標題、內文、編號都找得到，多個詞都要符合", () => {
    expect(filterRows(rows, "烤溫").map((r) => r.seq)).toEqual([1, 4]);
    expect(filterRows(rows, "n-02").map((r) => r.seq)).toEqual([2]);
    expect(filterRows(rows, "含水 影響").map((r) => r.seq)).toEqual([1]);
    expect(filterRows(rows, "  ")).toHaveLength(4);
  });

  it("排序：連結數多的在前，同分依建立順序；可以反過來", () => {
    expect(sortRows(rows, "deg", 1).map((r) => r.seq)).toEqual([2, 1, 4, 3]);
    expect(sortRows(rows, "deg", -1).map((r) => r.seq)).toEqual([3, 1, 4, 2]);
    expect(sortRows(rows, "id", -1).map((r) => r.seq)).toEqual([4, 3, 2, 1]);
    expect(sortRows(rows, "len", 1)[0].seq).toBe(3);
  });

  it("A–Z：英數在前，沒有標題的排最後", () => {
    const az = sortRows(rows, "az", 1).map((r) => r.seq);
    expect(az[0]).toBe(2);
    expect(az[az.length - 1]).toBe(3);
  });

  it("複製多個節點：每個節點一段，附編號與標題", () => {
    expect(rowsToText([rows[0], rows[1]])).toBe("【N-01 含水量】\n含水量受烤溫影響\n\n【N-02 Apple】");
  });

  it("摘要：合併空白並截斷", () => {
    expect(preview("第一行\n\n第二行")).toBe("第一行 第二行");
    expect(preview("一二三四五", 3)).toBe("一二三…");
  });

  it("條件篩選：每一項都要符合，沒設條件時全部", () => {
    const rs = [
      { ...row(1, "A", "短", 0), type: "code", byAi: true },
      { ...row(2, "B", "很長的內文內容", 2), pinned: true, cites: 1, hue: "#ff3ea5" },
      { ...row(3, "C", "", 0), active: true, createdAt: 5000 },
      { ...row(4, "D", "x", 3), type: "document", byAi: true },
    ];
    const ids = (c: Partial<typeof NO_COND>) => matchCond(rs, { ...NO_COND, ...c }).map((r) => r.seq);
    expect(condOn(NO_COND)).toBe(false);
    expect(condOn({ ...NO_COND, degMax: 0 })).toBe(true);
    expect(ids({})).toEqual([1, 2, 3, 4]);
    expect(ids({ kind: "code" })).toEqual([1]);
    expect(ids({ kind: "note" })).toEqual([2, 3, 4]);
    expect(ids({ by: "ai" })).toEqual([1, 4]);
    expect(ids({ by: "human" })).toEqual([2, 3]);
    expect(ids({ degMax: 0 })).toEqual([1, 3]);
    expect(ids({ degMin: 2, degMax: 2 })).toEqual([2]);
    expect(ids({ lenMax: 1 })).toEqual([1, 3, 4]);
    expect(ids({ lenMin: 5 })).toEqual([2]);
    expect(ids({ hue: "#ff3ea5" })).toEqual([2]);
    expect(ids({ pinned: "yes" })).toEqual([2]);
    expect(ids({ pinned: "no", cites: "no", active: "no" })).toEqual([1, 4]);
    expect(ids({ active: "yes" })).toEqual([3]);
    expect(ids({ from: 4, to: 5000 })).toEqual([3, 4]);
    expect(ids({ by: "ai", degMin: 1 })).toEqual([4]);
    expect(ids({ seqMin: 2, seqMax: 3 })).toEqual([2, 3]);
    expect(ids({ q: "長的" })).toEqual([2]);
    expect(ids({ q: "n-04", kind: "note" })).toEqual([4]);
  });
});

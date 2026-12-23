import { describe, expect, it } from "vitest";
import { citeRe, idsIn, labelIndex, labelOf, nodeLabel, prefixOf, toLabel } from "./node-label";

describe("節點編號", () => {
  it("依類型給前綴，其他類型都是 N", () => {
    expect(nodeLabel({ type: "note", seq: 5 })).toBe("N-05");
    expect(nodeLabel({ type: "document", seq: 1 })).toBe("N-01");
    expect(nodeLabel({ type: "code", seq: 1 })).toBe("C-01");
    expect(nodeLabel({ type: "file", seq: 12 })).toBe("D-12");
    expect(prefixOf("unknown")).toBe("N");
  });

  it("模型寫的編號正規化", () => {
    expect(toLabel("n5")).toBe("N-05");
    expect(toLabel("[C-01]")).toBe("C-01");
    expect(toLabel("d03")).toBe("D-03");
    expect(toLabel("7")).toBe("N-07");
    expect(toLabel(7)).toBe("N-07");
    expect(toLabel("X-01")).toBeNull();
    expect(toLabel("食譜")).toBeNull();
    expect(labelOf("c", "1")).toBe("C-01");
  });

  it("不同類型的同號節點分得開", () => {
    const nodes = [
      { id: "a", type: "note", seq: 1 },
      { id: "b", type: "code", seq: 1 },
      { id: "c", type: "file", seq: 1 },
    ];
    const idx = labelIndex(nodes);
    expect(idsIn("見 [D-01] 與 [N-1]，程式在 [C-01]；[X-01] 不算", idx)).toEqual(["c", "a", "b"]);
    expect(idsIn("@路徑 N-01→C-01", idx, false)).toEqual(["a", "b"]);
  });

  it("前面緊接英文字母的不算編號", () => {
    expect(idsIn("COVID-19 與 C-01", labelIndex([{ id: "x", type: "file", seq: 19 }, { id: "y", type: "code", seq: 1 }]), false)).toEqual(["y"]);
    expect("[n-05]".match(citeRe())).toEqual(["[n-05]"]);
  });
});

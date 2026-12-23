import { describe, expect, it } from "vitest";
import { buildTree } from "./draft-tree";

const n = (id: string, type = "note", isNew = false) => ({ id, type, isNew });

describe("buildTree", () => {
  it("問題在最上面，原因、子問題、解法依序排在底下，草稿掛在它連到的節點下", () => {
    const rows = buildTree(
      [n("s", "solution", true), n("q", "question"), n("c", "cause", true), n("d", "note", true), n("c2", "cause")],
      [
        { a: "s", b: "q", rel: "solves" },
        { a: "c", b: "q", rel: "cause_of" },
        { a: "c2", b: "c", rel: "cause_of" },
        { a: "d", b: "c2" },
      ],
    );
    expect(rows.map((r) => `${"  ".repeat(r.depth)}${r.id}`)).toEqual(["q", "  c", "    c2", "      d", "  s"]);
    expect(rows.find((r) => r.id === "s")!.last).toBe(true);
    expect(rows.find((r) => r.id === "c")!.last).toBe(false);
    // d 的祖先：c 後面還有兄弟 s（畫 │）、c2 是 c 底下最後一個（不畫）
    expect(rows.find((r) => r.id === "d")!.guides).toEqual([true, false]);
  });

  it("沒有方向的連結從既有節點往外長；不相連的各自是根；有方向的環不會無限走", () => {
    const rows = buildTree(
      [n("new", "note", true), n("a"), n("b"), n("x"), n("q1", "question"), n("q2", "question")],
      [
        { a: "new", b: "a" },
        { a: "a", b: "b" },
        { a: "q1", b: "q2", rel: "sub_of" },
        { a: "q2", b: "q1", rel: "sub_of" },
      ],
    );
    expect(rows.map((r) => `${r.depth}${r.id}`)).toEqual(["0q2", "1q1", "0a", "1new", "1b", "0x"]);
  });
});

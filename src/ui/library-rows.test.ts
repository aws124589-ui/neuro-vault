import { describe, expect, it } from "vitest";
import type { Library } from "../data/types";
import { buildLibRows, catCounts, filterLibRows, sortLibRows } from "./library-rows";

const node = (id: string, tab_id: string, type: string, title: string, chars: number, t: number) => ({
  id, tab_id, seq: 1, type, title, chars, links: 0, attachments: 0, created_by: "human", created_at: t, updated_at: t,
});

const lib: Library = {
  nodes: [
    node("n1", "A", "note", "蛋糕", 10, 1),
    node("n2", "A", "code", "main.rs", 300, 5),
    node("n3", "B", "file", "食譜.pdf", 0, 3),
    node("n4", "A", "chat", "聊蛋糕", 0, 4),
    node("n5", "X", "note", "看不到的分頁", 1, 9),
  ],
  chats: [{ id: "c1", tab_id: "A", title: "聊蛋糕", origin: "chatgpt", messages: 12, bytes: 900, created_at: 2, updated_at: 6 }],
  sources: [{ id: "s1", tab_id: "B", kind: "file", uri: "C:\\docs\\食譜.pdf", title: "食譜.pdf", storage: "external", uses: 1, node_id: "n3", created_at: 3, disk: "missing", file_size: null }],
};
const tabs = [
  { id: "A", name: "甜點" },
  { id: "B", name: "Books" },
];

describe("library rows", () => {
  const rows = buildLibRows(lib, tabs);

  it("合併節點、對話、附件；對話節點與看不到的分頁不列", () => {
    expect(rows.map((r) => r.key).sort()).toEqual(["chat:c1", "node:n1", "node:n2", "node:n3", "source:s1"]);
    const code = rows.find((r) => r.id === "n2")!;
    expect([code.cat, code.label, code.tabName]).toEqual(["code", "C-01", "甜點"]);
    expect(rows.find((r) => r.id === "n3")!.cat).toBe("file");
    expect(rows.find((r) => r.id === "s1")!.nodeId).toBe("n3");
  });

  it("分類計數", () => {
    expect(catCounts(rows)).toEqual({ all: 5, note: 1, file: 1, code: 1, chat: 1, source: 1 });
  });

  it("依分類、分頁、文字篩選（含路徑與分頁名稱）", () => {
    expect(filterLibRows(rows, "chat", "", "").map((r) => r.id)).toEqual(["c1"]);
    expect(filterLibRows(rows, "all", "B", "").length).toBe(2);
    expect(filterLibRows(rows, "all", "", "docs").map((r) => r.id)).toEqual(["s1"]);
    expect(filterLibRows(rows, "all", "", "甜點").length).toBe(3);
    expect(filterLibRows(rows, "all", "", "c-01").map((r) => r.id)).toEqual(["n2"]);
    expect(filterLibRows(rows, "all", "", "", true).map((r) => r.id)).toEqual(["s1"]);
  });

  it("排序：日期預設新的在前，名稱英數在前", () => {
    expect(sortLibRows(rows, "edited", 1).map((r) => r.id)).toEqual(["c1", "n2", "n3", "s1", "n1"]);
    expect(sortLibRows(rows, "name", 1)[0].title).toBe("main.rs");
    expect(sortLibRows(rows, "size", -1)[0].size).toBe(-1);
    expect(sortLibRows(rows, "tab", 1).map((r) => r.tabId)).toEqual(["A", "A", "A", "B", "B"]);
  });
});

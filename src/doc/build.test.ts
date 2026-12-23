import { describe, expect, it } from "vitest";
import { buildImportFile, mergeImportFiles } from "./build";
import type { Analysis } from "./pipeline";

const page = (a: number, b: number | null = null) => ({ loc_kind: "page" as const, loc_start: a, loc_end: b });

const analysis: Analysis = {
  title: "年度報告",
  summary: "今年甜度成長。",
  concepts: [
    { title: "甜度", summary: "成長 20%", locs: [page(3), page(5, 7)], count: 2, order: 0, sec: 0 },
    { title: "糖量", summary: "下降", locs: [page(9)], count: 1, order: 1, sec: 1 },
    { title: "不要的", summary: "x", locs: [page(1)], count: 1, order: 2, sec: 1 },
  ],
  links: [
    { a: 0, b: 1, reason: "互相影響" },
    { a: 0, b: 2, reason: "被刪掉的概念" },
  ],
  warns: ["有 1 段失敗"],
};

function build() {
  let i = 0;
  return buildImportFile(analysis, {
    keep: [1, 0],
    titles: { 1: "營運糖量" },
    file: { path: "C:\\資料\\食譜.pdf", name: "食譜.pdf", size: 1234, mime: "application/pdf", pageCount: 20 },
    model: "qwen",
    now: 1000,
    newId: () => `id${++i}`,
    view: { w: 1280, h: 800 },
    appVersion: "test",
  });
}

describe("buildImportFile", () => {
  const f = build();

  it("一個分頁：文件總覽（document）加上保留的概念，全部標成 AI 建立", () => {
    expect(f.tabs).toHaveLength(1);
    expect(f.tabs[0].name).toBe("📄 食譜");
    expect(f.nodes.map((n) => [n.seq, n.type, n.title])).toEqual([
      [1, "document", "年度報告"],
      [2, "note", "甜度"],
      [3, "note", "營運糖量"],
    ]);
    expect(f.nodes.every((n) => n.created_by === "ai" && n.ai_model === "qwen")).toBe(true);
    expect(f.nodes[0].body).toContain("注意：有 1 段失敗");
  });

  it("來源記錄完整路徑，總覽節點掛附件", () => {
    expect(f.sources[0]).toMatchObject({ kind: "file", uri: "C:\\資料\\食譜.pdf", title: "食譜.pdf", page_count: 20 });
    expect(f.attachments[0].node_id).toBe(f.nodes[0].id);
  });

  it("每個概念的每個出處都是結構化的頁碼", () => {
    const of = (title: string) => f.citations.filter((c) => c.target_id === f.nodes.find((n) => n.title === title)!.id);
    expect(of("甜度").map((c) => [c.loc_kind, c.loc_start, c.loc_end])).toEqual([["page", 3, null], ["page", 5, 7]]);
    expect(of("營運糖量").map((c) => c.loc_start)).toEqual([9]);
    expect(of("年度報告")[0].loc_kind).toBe("none");
  });

  it("關係：總覽連到每個概念，加上概念之間保留下來的關聯（附理由）", () => {
    expect(f.relations).toHaveLength(3);
    expect(f.relations.filter((r) => r.note === "互相影響")).toHaveLength(1);
    expect(f.relations.every((r) => r.from_id < r.to_id && r.created_by === "ai")).toBe(true);
  });
});

describe("自動整理檔案：排法與合成一個分頁", () => {
  let n = 0;
  const one = (name: string, layout?: "ring" | "line") =>
    buildImportFile(analysis, {
      keep: [0, 1, 2],
      titles: {},
      file: { path: `C:\${name}`, name, size: 1, mime: "text/plain", pageCount: null },
      model: "m",
      now: 1,
      newId: () => `${name}-${++n}`,
      view: { w: 1280, h: 800 },
      appVersion: "t",
      layout,
    });
  it("時間線由左到右排成一列、固定", () => {
    const f = one("a.txt", "line");
    const notes = f.nodes.filter((x) => x.type === "note");
    expect(notes.map((x) => x.y)).toEqual([220, 220, 220]);
    expect(notes[0].x).toBeLessThan(notes[1].x);
    expect(notes.every((x) => x.pinned)).toBe(true);
  });
  it("合成一個分頁：同一個分頁 id、編號重排不重複、各群不重疊、節點都固定", () => {
    const m = mergeImportFiles([one("a.txt"), one("b.txt"), one("c.txt")], "🗃 測試", { w: 1280, h: 800 })!;
    expect(m.tabs).toHaveLength(1);
    expect(m.tabs[0].name).toBe("🗃 測試");
    const tab = m.tabs[0].id;
    expect(m.nodes.every((x) => x.tab_id === tab) && m.relations.every((r) => r.tab_id === tab) && m.sources.every((s) => s.tab_id === tab)).toBe(true);
    expect(new Set(m.nodes.map((x) => x.seq)).size).toBe(m.nodes.length);
    expect(m.nodes.every((x) => x.pinned)).toBe(true);
    expect(m.sources).toHaveLength(3);
    // 三個總覽不在同一個位置
    const docs = m.nodes.filter((x) => x.type === "document");
    expect(new Set(docs.map((d) => `${d.x},${d.y}`)).size).toBe(3);
    expect(mergeImportFiles([], "x", { w: 1, h: 1 })).toBeNull();
  });
});

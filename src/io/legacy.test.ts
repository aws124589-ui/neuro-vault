import { describe, expect, it } from "vitest";
import { convertImport, parseCiteLabel } from "./legacy";

function env() {
  let i = 0;
  return { now: 1_000_000, newId: () => `id${++i}`, appVersion: "test" };
}

/** 舊版 v3 完整備份（結構照舊版匯出的格式）。 */
const v3 = {
  app: "NEURO//VAULT",
  version: 3,
  active: "T2",
  tabs: [
    {
      id: "T1",
      name: "📖 使用說明",
      data: { nodes: [{ id: "T-01", title: "歡迎", x: 0, y: 0, color: "#00e5ff", created: 1 }], links: [] },
      cam: null,
    },
    {
      id: "T2",
      name: "工作",
      protected: true,
      cam: { x: 10, y: 20, z: 1.5 },
      data: {
        app: "NEURO//VAULT",
        version: 2,
        anchor: { x: 100, y: 50 },
        zones: { "0,0": "#00E5FF", "bad": "#123456", "1,1": "red" },
        nodes: [
          { id: "N-01", x: 1, y: 2, title: "甲", body: "內文", color: "#FF3EA5", created: 500, pinned: true,
            docs: [{ path: "C:\\資料\\報告.pdf#page=3", name: "報告" }, { path: "C:/資料/報告.pdf#page=12", name: "" }, { path: "" }] },
          { id: "N-02", x: 5, y: 6, title: "乙", body: "", color: "nope", created: 900 },
          { id: "N-02", title: "重複" },
          { id: "X", title: "沒有數字" },
        ],
        links: [
          { a: "N-01", b: "N-02" },
          { a: "N-02", b: "N-01" },
          { a: "N-01", b: "N-01" },
          { a: "N-01", b: "ghost" },
        ],
      },
    },
  ],
};

describe("convertImport：舊版 v3 完整備份", () => {
  const r = convertImport(v3, "backup.json", env());

  it("判斷成完整備份，略過使用說明分頁", () => {
    expect(r.kind).toBe("v3");
    expect(r.mode).toBe("replace");
    expect(r.file.tabs.map((t) => t.name)).toEqual(["工作"]);
    expect(r.notes.some((n) => n.includes("使用說明"))).toBe(true);
  });

  it("分頁：重心、視角、區塊（只保留合法的）、受保護標記、目前分頁", () => {
    const t = r.file.tabs[0];
    expect(t.anchor).toEqual({ x: 100, y: 50 });
    expect(t.camera).toEqual({ x: 10, y: 20, z: 1.5 });
    expect(t.zones).toEqual([{ bx: 0, by: 0, color: "#00e5ff" }]);
    expect(t.locked).toBe(true);
    expect(t.position).toBe(0);
    expect(t.created_at).toBe(500);
    expect(r.file.active_tab).toBe(t.id);
  });

  it("節點：新 id、流水號、顏色、重複的略過、沒有數字的接在最後", () => {
    const ns = r.file.nodes;
    expect(ns.map((n) => [n.title, n.seq])).toEqual([["甲", 1], ["乙", 2], ["沒有數字", 3]]);
    expect(ns[0]).toMatchObject({ color: "#ff3ea5", pinned: true, created_at: 500, updated_at: 500, type: "note", created_by: "human" });
    expect(ns[1].color).toBe("#00ff9d"); // 不合法 → 依位置取色盤
    expect(ns.every((n) => n.tab_id === r.file.tabs[0].id)).toBe(true);
  });

  it("關係：不分方向去重、略過自連與斷掉的，標成 legacy", () => {
    expect(r.file.relations).toHaveLength(1);
    const rel = r.file.relations[0];
    expect(rel.from_id < rel.to_id).toBe(true);
    expect(rel).toMatchObject({ type: "related", created_by: "legacy", created_at: 900 });
  });

  it("相關文檔：解析頁碼、同一份檔案共用來源", () => {
    expect(r.file.sources).toHaveLength(1);
    expect(r.file.sources[0]).toMatchObject({ kind: "file", uri: "C:\\資料\\報告.pdf", title: "報告" });
    expect(r.file.attachments.map((a) => [a.label, a.loc_kind, a.loc_start, a.position])).toEqual([
      ["報告", "page", 3, 0],
      ["", "page", 12, 1],
    ]);
  });
});

describe("convertImport：單張圖與 v4", () => {
  it("單張圖加成新分頁，名稱取自檔名", () => {
    const r = convertImport({ nodes: [{ id: "N-01", title: "a" }], links: [] }, "neurovault-研究筆記.json", env());
    expect(r.mode).toBe("append");
    expect(r.kind).toBe("single");
    expect(r.file.tabs[0].name).toBe("研究筆記");
    expect(r.file.nodes[0].x).toBeTypeOf("number");
  });

  it("v4 原樣回傳；較新的版本拒絕", () => {
    const f = { format: "neurovault", version: 4, tabs: [] };
    expect(convertImport(f, "x.json", env()).kind).toBe("v4");
    expect(() => convertImport({ format: "neurovault", version: 5 }, "x.json", env())).toThrow(/較新/);
  });

  it("只有挑選分頁的 v4（scope = tabs）加入成新分頁，不取代", () => {
    const r = convertImport({ format: "neurovault", version: 4, scope: "tabs", tabs: [] }, "x.json", env());
    expect([r.mode, r.kind]).toEqual(["append", "tabs"]);
    expect(convertImport({ format: "neurovault", version: 4, scope: "full", tabs: [] }, "x.json", env()).mode).toBe("replace");
  });

  it("無法辨識的格式", () => {
    expect(() => convertImport({ hello: 1 }, "x.json", env())).toThrow(/無法辨識/);
  });
});

describe("convertImport：旗艦版 AI 文件分析分頁", () => {
  const graph = {
    nodes: [
      { id: "N-01", title: "報告總覽", pinned: true, created: 10,
        body: "摘要…\n\n來源檔案：食譜.pdf\n整理日期：2025/01/01 10:00（旗艦版 AI 文件分析，模型 qwen3:8b）" },
      { id: "N-02", title: "甜度", body: "甜度成長 20%。\n\n出處：p.3、p.5–7、投影片 2、第 1 部分", created: 11 },
      { id: "N-03", title: "風險", body: "烤溫風險。\n\n出處：p.9、附錄", created: 12 },
      { id: "N-04", title: "人工補充", body: "我自己加的", created: 13 },
    ],
    links: [{ a: "N-01", b: "N-02" }],
  };
  const r = convertImport(graph, "食譜.json", env());
  const byTitle = (t: string) => r.file.nodes.find((n) => n.title === t)!;

  it("建立來源（沒有路徑），總覽節點變成文件類型", () => {
    const src = r.file.sources.find((s) => s.title === "食譜.pdf")!;
    expect(src).toMatchObject({ kind: "file", uri: null });
    expect(byTitle("報告總覽")).toMatchObject({ type: "document", created_by: "ai", ai_model: "qwen3:8b" });
  });

  it("全部標籤都解析成功：轉成出處並從內文移除", () => {
    const n = byTitle("甜度");
    expect(n.body).toBe("甜度成長 20%。");
    expect(n.created_by).toBe("ai");
    const locs = r.file.citations.filter((c) => c.target_id === n.id).map((c) => [c.loc_kind, c.loc_start, c.loc_end]);
    expect(locs).toEqual([["page", 3, null], ["page", 5, 7], ["slide", 2, null], ["none", null, null]]);
  });

  it("有標籤無法解析：內文保持原樣，能解析的仍轉成出處", () => {
    const n = byTitle("風險");
    expect(n.body).toContain("出處：p.9、附錄");
    expect(r.file.citations.filter((c) => c.target_id === n.id)).toHaveLength(1);
  });

  it("沒有出處的節點維持人工建立；關係維持 legacy", () => {
    expect(byTitle("人工補充").created_by).toBe("human");
    expect(r.file.relations[0].created_by).toBe("legacy");
  });
});

describe("parseCiteLabel", () => {
  it.each([
    ["p.3", { loc_kind: "page", loc_start: 3, loc_end: null }],
    ["p.3–7", { loc_kind: "page", loc_start: 3, loc_end: 7 }],
    ["投影片 2–5", { loc_kind: "slide", loc_start: 2, loc_end: 5 }],
    ["圖片", { loc_kind: "none", loc_start: null, loc_end: null }],
  ])("%s", (s, want) => expect(parseCiteLabel(s)).toEqual(want));
  it("無法解析", () => expect(parseCiteLabel("附錄")).toBeNull());
});

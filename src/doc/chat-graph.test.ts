import { describe, expect, it } from "vitest";
import { buildChatGraph, chatMaxNodes, chatPathFrom, chatUnits, NEXT } from "./chat-graph";
import { analyze, locateQuote, makeChunks } from "./pipeline";
import type { Analysis } from "./pipeline";

const msgs = [
  { seq: 1, role: "user" as const, content: "什麼是 REM 睡眠？" },
  { seq: 2, role: "assistant" as const, content: "REM 是快速眼動期，夢多半發生在這時候。" },
  { seq: 3, role: "user" as const, content: "  " },
  { seq: 4, role: "user" as const, content: "睡眠癱瘓呢？" },
  { seq: 5, role: "assistant" as const, content: "睡眠癱瘓是醒來時腦幹仍在抑制肌肉。" },
];

describe("對話整理", () => {
  it("每則訊息是一個單位，空白訊息略過，切段時標出〔#N〕", () => {
    const units = chatUnits(msgs);
    expect(units.map((u) => [u.loc_kind, u.n])).toEqual([
      ["message", 1],
      ["message", 2],
      ["message", 4],
      ["message", 5],
    ]);
    expect(units[0].text).toBe("使用者：什麼是 REM 睡眠？");
    const { chunks } = makeChunks(units, 8192);
    expect(chunks[0].text).toContain("〔#4〕\n使用者：睡眠癱瘓呢？");
    expect(chunks[0].loc).toEqual({ loc_kind: "message", loc_start: 1, loc_end: 5 });
    expect(chunks[0].label).toBe("第 1–5 則");
    expect(locateQuote(chunks[0].text, "醒來時腦幹仍在抑制肌肉")).toMatchObject({ kind: "message", page: 5 });
  });

  it("概念數依字數，最少 6", () => {
    expect(chatMaxNodes(msgs, 20)).toBe(6);
    expect(chatMaxNodes([{ content: "字".repeat(1200) }], 20)).toBe(15);
    expect(chatMaxNodes([{ content: "字".repeat(60000) }], 20)).toBe(20);
    expect(chatMaxNodes(msgs, 4)).toBe(4);
  });

  it("整段流程：用對話的提示詞，出處是第幾則訊息", async () => {
    const asked: string[] = [];
    const a = await analyze(
      { kind: "text", units: chatUnits(msgs), pageCount: null, mime: "text/plain", scanned: false },
      {
        fileName: "睡眠",
        chat: true,
        maxNodes: 6,
        ctx: 8192,
        async ask(m) {
          asked.push(m[1].content);
          if (asked.length === 1)
            return {
              concepts: [
                { title: "睡眠癱瘓", summary: "醒來時肌肉仍被抑制", pages: [5], quote: "醒來時腦幹仍在抑制肌肉" },
                { title: "REM", summary: "快速眼動期", pages: [2] },
              ],
            };
          return { title: "睡眠問答", summary: "談 REM 與睡眠癱瘓", links: [{ a: 1, b: 2, reason: "都在 REM" }] };
        },
        step() {},
        log() {},
        aborted: () => false,
      },
    );
    expect(asked[0]).toContain("和 AI 的對話「睡眠」");
    expect(asked[0]).toContain("訊息編號");
    expect(asked[1]).toContain("這段對話的主題");
    expect(a.concepts.map((c) => [c.title, c.locs.map((l) => [l.loc_kind, l.loc_start])])).toEqual([
      ["睡眠癱瘓", [["message", 5]]],
      ["REM", [["message", 2]]],
    ]);
  });

  it("組成內容：總覽＋依第一次出現順序串成路徑，關聯不和路徑重複", () => {
    const a: Analysis = {
      title: "睡眠問答",
      summary: "談 REM 與睡眠癱瘓",
      warns: [],
      concepts: [
        { title: "睡眠癱瘓", summary: "s1", locs: [{ loc_kind: "message", loc_start: 5, loc_end: null, quote: "腦幹" }], count: 1, order: 0, sec: 0 },
        { title: "REM", summary: "s2", locs: [{ loc_kind: "message", loc_start: 2, loc_end: null }], count: 1, order: 1, sec: 0 },
        { title: "腦幹", summary: "s3", locs: [{ loc_kind: "message", loc_start: 5, loc_end: null }], count: 1, order: 2, sec: 0 },
      ],
      links: [
        { a: 1, b: 0, reason: "重複" },
        { a: 1, b: 2, reason: "相關" },
      ],
    };
    let k = 0;
    const g = buildChatGraph(a, { tabId: "T", chat: { id: "C1", title: "原本的標題" }, model: "m", now: 1000, newId: () => `id${String(++k).padStart(2, "0")}`, center: { x: 500, y: 0 } });
    const title = (id: string) => g.content.nodes.find((n) => n.id === id)!.title;
    expect(g.path.map(title)).toEqual(["睡眠問答", "REM", "睡眠癱瘓", "腦幹"]);
    const ov = g.content.nodes[0];
    expect(ov).toMatchObject({ type: "document", pinned: true, x: 500, y: 0, tab_id: "T" });
    expect(g.content.nodes.every((n) => n.pinned)).toBe(true);
    const next = g.content.relations.filter((r) => r.type === NEXT);
    expect(next.map((r) => [title(r.from_id), title(r.to_id), r.note])).toEqual([
      ["睡眠問答", "REM", "#2"],
      ["REM", "睡眠癱瘓", "#5"],
      ["睡眠癱瘓", "腦幹", "#5"],
    ]);
    // REM–睡眠癱瘓 已經在路徑上，只多建 REM–腦幹
    expect(g.content.relations.filter((r) => r.type === "related").map((r) => r.note)).toEqual(["相關"]);
    expect(g.content.sources).toMatchObject([{ kind: "chat", uri: "C1", title: "原本的標題", storage: "external" }]);
    expect(g.content.attachments).toMatchObject([{ node_id: ov.id, source_id: g.content.sources[0].id, loc_kind: "none" }]);
    expect(g.content.citations.map((c) => [title(c.target_id), c.loc_kind, c.loc_start, c.quote])).toEqual([
      ["REM", "message", 2, ""],
      ["睡眠癱瘓", "message", 5, "腦幹"],
      ["腦幹", "message", 5, ""],
    ]);

    // 沿 next 走回路徑
    const p = chatPathFrom(ov.id, g.content.relations)!;
    expect(p.path).toEqual(g.path);
    expect(p.notes).toEqual(["", "#2", "#5", "#5"]);
    expect(chatPathFrom(g.path[3], g.content.relations)).toBeNull();
  });

  it("重新整理同一段對話時沿用原本的來源", () => {
    const src = { id: "S", tab_id: "T", kind: "chat", uri: "C1", storage: "external", stored_name: null, title: "x", mime: null, size: null, sha256: null, page_count: null, created_at: 0, updated_at: 0 };
    const a: Analysis = { title: "", summary: "", warns: [], links: [], concepts: [{ title: "A", summary: "", locs: [{ loc_kind: "message", loc_start: 1, loc_end: null }], count: 1, order: 0, sec: 0 }] };
    let k = 0;
    const g = buildChatGraph(a, { tabId: "T", chat: { id: "C1", title: "對話" }, source: src, model: "m", now: 0, newId: () => `n${++k}`, center: { x: 0, y: 0 } });
    expect(g.content.sources).toEqual([]);
    expect(g.content.attachments[0].source_id).toBe("S");
    expect(g.content.citations[0].source_id).toBe("S");
    expect(g.content.nodes[0].title).toBe("對話");
  });

  it("對話節點：新建時放在總覽下方、共用來源；已經有的話只連過去", () => {
    const a: Analysis = { title: "總覽", summary: "", warns: [], links: [], concepts: [{ title: "A", summary: "", locs: [], count: 1, order: 0, sec: 0 }] };
    let k = 0;
    const opt = { tabId: "T", chat: { id: "C1", title: "對話" }, model: "m", now: 0, newId: () => `n${++k}`, center: { x: 0, y: 0 } };
    const g = buildChatGraph(a, { ...opt, chatNode: "new" });
    const cn = g.content.nodes.find((n) => n.type === "chat")!;
    expect(cn).toMatchObject({ title: "對話", body: "", created_by: "human", x: 0 });
    expect(cn.y).toBeGreaterThan(0);
    expect(g.content.attachments.map((x) => [x.node_id, x.source_id])).toEqual([
      [g.overviewId, g.content.sources[0].id],
      [cn.id, g.content.sources[0].id],
    ]);
    expect(g.content.relations.some((r) => r.from_id === g.overviewId && r.to_id === cn.id && r.type === "related")).toBe(true);
    // 路徑不經過對話節點
    expect(g.path).not.toContain(cn.id);

    const h = buildChatGraph(a, { ...opt, chatNode: "OLD" });
    expect(h.content.nodes.some((n) => n.type === "chat")).toBe(false);
    expect(h.content.relations.some((r) => r.from_id === h.overviewId && r.to_id === "OLD")).toBe(true);
    expect(h.content.attachments).toHaveLength(1);
  });
});

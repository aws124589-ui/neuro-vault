import { describe, expect, it } from "vitest";
import type { Node } from "../data/types";
import { BUILD_LEVELS, buildExtractPrompt, extractToTags, HISTORY_TURNS, buildChatPrompt, CHAT_MODES, type ChatTurn, FOCUS_MIN_CHARS, noteLimits, REF_ONLINE, regenRequest } from "./chat";
import { GraphStreamParser } from "./graph-stream";
import { pt } from "./prompts";

const node = (seq: number, title: string, body: string): Node => ({
  id: `n${seq}`, tab_id: "t", seq, type: "note", title, body, color: null, x: 0, y: 0, pinned: false,
  created_by: "human", ai_model: null, confidence: null, created_at: 0, updated_at: 0,
});

describe("buildChatPrompt", () => {
  const notes = [{ node: node(2, "砂糖用量", "每百克 0.52 匙"), cites: [], depth: 0 as const }, { node: node(10, "含水量", "52%".repeat(200)), cites: [] }];

  it("最新一則附上相關筆記、草稿與訊息；舊對話只留文字", () => {
    const history: ChatTurn[] = [
      { role: "user", content: "上一輪問題" },
      { role: "assistant", content: "上一輪回答" },
    ];
    const m = buildChatPrompt({ history, message: "那含水會怎樣？", notes, relations: [], build: true, drafts: ["口感優勢"] });
    expect(m.map((x) => x.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(m[0].content).toContain("@內文 筆記編號｜");
    const last = m[3].content;
    expect(last).toContain("★N-02｜砂糖用量｜每百克 0.52 匙");
    expect(last).toContain("N-10｜含水量｜");
    expect(last.length).toBeLessThan(700);
    expect(last).toContain("還沒加入的草稿節點：口感優勢");
    expect(last.endsWith("使用者：那含水會怎樣？")).toBe(true);
  });

  it("不建圖時沒有標記規則；對話只保留最近幾則", () => {
    const history: ChatTurn[] = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `第 ${i} 則` }));
    const m = buildChatPrompt({ history, message: "Q", notes: [], relations: [], build: false, drafts: ["x"] });
    expect(m[0].content).not.toContain("@節點");
    expect(m).toHaveLength(HISTORY_TURNS + 2);
    expect(m[1].content).toBe(`第 ${20 - HISTORY_TURNS} 則`);
    expect(m[m.length - 1].content).not.toContain("草稿");
  });
});

describe("附檔與文件節點", () => {
  const base = { history: [], message: "這份報告的重點？", notes: [], relations: [], build: false };

  it("附檔放在最新一則訊息裡；沒有文字的檔案提示內容在圖片中，圖片附在同一則", () => {
    const m = buildChatPrompt({
      ...base,
      files: [
        { name: "食譜.pdf", text: "〔p.1〕\n甜度成長 12%" },
        { name: "圖表.png", text: "" },
      ],
      images: ["b64"],
    });
    const last = m[m.length - 1];
    expect(last.content).toContain("【食譜.pdf】\n〔p.1〕\n甜度成長 12%");
    expect(last.content).toContain(`【圖表.png】\n${pt("chat.fileImages")}`);
    expect(last.images).toEqual(["b64"]);
    expect(m[0].images).toBeUndefined();
  });

  it("沒有附檔時不出現附檔段落", () => {
    const m = buildChatPrompt(base);
    expect(m[m.length - 1].content).not.toContain("【");
    expect(m[m.length - 1].images).toBeUndefined();
  });

  it("上下文很小、分不到預算時，文件節點的內文（檔案文字）至少給的字數比一般筆記多", () => {
    const long = "字".repeat(5000);
    const file = { ...node(3, "食譜.pdf", long), type: "file" };
    const m = buildChatPrompt({ ...base, notes: [{ node: file, cites: [] }, { node: node(4, "筆記", long), cites: [] }], ctx: 1024 });
    const last = m[m.length - 1].content;
    const line = (label: string) => last.split("\n").find((l) => l.startsWith(label))!;
    expect(line("D-03").length).toBeGreaterThan(1200);
    expect(line("N-04").length).toBeLessThan(300);
  });
});

describe("對話情境", () => {
  const base = { history: [], message: "hi", notes: [], relations: [], build: false };

  it("每個情境都有提示詞，而且加在系統提示詞裡", () => {
    for (const m of CHAT_MODES) {
      const sys = buildChatPrompt({ ...base, mode: m.id })[0].content;
      expect(sys).toContain(pt(`chat.mode.${m.id}`));
    }
  });

  it("沒指定情境時用「討論」", () => {
    expect(buildChatPrompt(base)[0].content).toContain(pt("chat.mode.discuss"));
  });

  it("重新回答的要求", () => {
    expect(regenRequest("shorter")).toBe(pt("chat.regen.shorter"));
    expect(regenRequest("longer")).not.toBe(regenRequest("shorter"));
  });
});

describe("建圖強度與補抽名詞", () => {
  const base = { history: [], message: "Q", notes: [], relations: [], build: true };

  it("每種強度的說明加在建圖規則後面；不建圖時都不加", () => {
    for (const l of BUILD_LEVELS) expect(buildChatPrompt({ ...base, level: l.id })[0].content).toContain(pt(`chat.build.${l.id}`));
    expect(buildChatPrompt(base)[0].content).toContain(pt("chat.build.rich"));
    expect(buildChatPrompt({ ...base, build: false })[0].content).not.toContain(pt("chat.build.rich"));
  });

  it("補抽提示詞附上既有筆記與草稿", () => {
    const m = buildExtractPrompt("睡眠癱瘓發生在 REM…", [{ label: "N-01", title: "睡眠癱瘓機制" }], ["幻覺機制"]);
    expect(m[1].content).toContain("N-01｜睡眠癱瘓機制");
    expect(m[1].content).toContain("幻覺機制");
    expect(m[1].content).toContain("睡眠癱瘓發生在 REM");
  });

  it("結果轉成標記行：節點在前、連結在後，分隔符號與換行會清掉", () => {
    const tags = extractToTags({
      nodes: [
        { title: "快速眼動期", body: "睡眠中做夢的階段｜第二行\n", links: ["N-01", "腦幹"] },
        { title: "腦幹", body: "控制肌肉張力", links: [] },
        { title: "", body: "沒標題略過" },
      ],
    });
    expect(tags.split("\n")).toEqual([
      "@節點 快速眼動期｜睡眠中做夢的階段 第二行｜",
      "@節點 腦幹｜控制肌肉張力｜",
      `@連結 快速眼動期｜N-01｜${pt("chat.extract.why")}`,
      `@連結 快速眼動期｜腦幹｜${pt("chat.extract.why")}`,
    ]);
    expect(extractToTags(null)).toBe("");
  });

  it("交給解析器：已經有的筆記與草稿不重複，連結對到既有筆記與同一批的新名詞", () => {
    const tags = extractToTags({ nodes: [{ title: "睡眠癱瘓機制", body: "重複" }, { title: "幻覺機制", body: "重複草稿" }, { title: "腦幹", body: "…", links: ["N-01", "快速眼動期"] }, { title: "快速眼動期", body: "…" }] });
    const p = new GraphStreamParser({
      nodes: [{ id: "a", type: "note", seq: 1, title: "睡眠癱瘓機制" }],
      linked: () => false,
      drafts: [{ key: "幻覺機制", title: "幻覺機制", body: "", basis: [] }],
    });
    const ev = [...p.feed(tags + "\n"), ...p.end()];
    expect(ev.filter((e) => e.type === "node").map((e) => e.type === "node" && e.node.title)).toEqual(["腦幹", "快速眼動期"]);
    expect(ev.filter((e) => e.type === "link")).toHaveLength(2);
    expect(ev.some((e) => e.type === "text" && e.text.trim())).toBe(false);
  });
});

describe("noteLimits", () => {
  const long = (n: number) => "字".repeat(n);
  const f = (seq: number, len: number) => ({ node: node(seq, `激活${seq}`, long(len)), cites: [], depth: 0 as const });

  it("激活的節點依上下文長度平分，短的用不完留給其他則", () => {
    const notes = [f(1, 40000), f(2, 1000), { node: node(3, "旁邊", long(5000)), cites: [], depth: 1 as const }];
    const m = noteLimits(notes, 32768);
    expect(m.get("n2")).toBe(1000);
    expect(m.get("n1")).toBe(16384 - 1000);
    // 沒激活的另外平分上下文的 1/4
    expect(m.get("n3")).toBe(5000);
  });

  it("沒激活的筆記合計分預算：短的給全文、長的平分剩下的，每則至少 250 字", () => {
    const side = (seq: number, len: number) => ({ node: node(seq, `筆記${seq}`, long(len)), cites: [] });
    const m = noteLimits([side(1, 300), side(2, 20000), side(3, 20000)], null);
    expect(m.get("n1")).toBe(300);
    expect(m.get("n2")).toBe(Math.floor((REF_ONLINE - 300) / 2));
    const tiny = noteLimits([side(1, 5000), side(2, 5000)], 1024);
    expect(tiny.get("n1")).toBe(250);
  });

  it("沒激活的程式碼節點至少給 1,200 字", () => {
    const code = { node: { ...node(1, "程式", long(5000)), type: "code" }, cites: [] };
    expect(noteLimits([code], 1024).get("n1")).toBe(1200);
  });

  it("線上服務（沒有上下文長度）激活的不限制", () => {
    expect(noteLimits([f(1, 90000)], null).get("n1")).toBeGreaterThanOrEqual(90000);
  });

  it("上下文很小時每則至少給 FOCUS_MIN_CHARS", () => {
    const m = noteLimits([f(1, 5000), f(2, 5000), f(3, 5000)], 2048);
    expect(m.get("n1")).toBe(FOCUS_MIN_CHARS);
  });

  it("buildChatPrompt 依 ctx 截斷激活的節點", () => {
    const m = buildChatPrompt({ history: [], message: "Q", notes: [f(1, 40000)], relations: [], build: false, ctx: 8192 });
    const line = m[m.length - 1].content.split("\n").find((l) => l.includes("激活1"))!;
    expect(line.length).toBeLessThan(4200);
    expect(line.length).toBeGreaterThan(4000);
  });
});

describe("問題解決情境", () => {
  const q = { ...node(1, "蛋糕塌陷", "烤好後中間凹下去"), type: "question", status: "doing" };
  const c = { ...node(2, "烤箱溫度不準", ""), type: "cause" };
  const s = { ...node(3, "買溫度計", ""), type: "solution", status: "failed" };
  const n = node(4, "一般筆記", "");
  const rel = (id: string, from: string, to: string, type: string) => ({
    id, tab_id: "t", from_id: from, to_id: to, type, note: "", created_by: "ai", ai_model: null, confidence: null, created_at: 0, updated_at: 0,
  });
  const rels = [rel("r1", "n2", "n1", "cause_of"), rel("r2", "n3", "n2", "solves"), rel("r3", "n4", "n1", "related")];

  it("問題圖列出問題、原因、解法的類型與狀態，以及有方向的關係；一般筆記不列", () => {
    const m = buildChatPrompt({ history: [], message: "還是會塌", notes: [], relations: [], build: true, mode: "problem", problem: { nodes: [q, c, s, n], relations: rels } });
    const last = m[m.length - 1].content;
    expect(last).toContain("Q-01｜問題｜處理中｜蛋糕塌陷｜烤好後中間凹下去");
    expect(last).toContain("N-03｜解法｜試過無效｜買溫度計");
    expect(last).toContain("N-02 → Q-01：是…的原因");
    expect(last).not.toContain("一般筆記");
    // 開著邊聊邊建圖才附上問題解決的標記規則
    expect(m[0].content).toContain("@原因 標題｜");
    const off = buildChatPrompt({ history: [], message: "x", notes: [], relations: [], build: false, mode: "problem", problem: { nodes: [], relations: [] } });
    expect(off[0].content).not.toContain("@原因");
    expect(off[off.length - 1].content).toContain(pt("chat.problem.none").trim());
  });
});

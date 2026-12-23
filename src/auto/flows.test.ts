import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../ai/client", () => ({
  chatStream: vi.fn(async () => "補好的內文，比原本完整很多。"),
  chatJson: vi.fn(async () => ({})),
  chatLogprobs: vi.fn(async () => ({ text: "", tokens: null })),
  isAborted: () => false,
}));

import { chatJson, chatLogprobs, chatStream } from "../ai/client";
import { type FlowHooks, type RunCtx, type RunResult, clampParams, flowById } from "./flows";
import { isAuthorized, forgetTab, setAuthorized } from "./authorize";
import type { OverviewRow } from "../ui/overview-rows";
import { t } from "../i18n";

const row = (id: string, byAi: boolean, body: string, type = "note", seq = 1): OverviewRow =>
  ({ id, seq, label: `N-${String(seq).padStart(2, "0")}`, title: id, body, color: "#fff", deg: 0, pinned: false, active: false, byAi, type, createdAt: 0 }) as OverviewRow;

/** 假的分頁：可以新增節點與連結 */
function setup(rows: OverviewRow[]) {
  const applied = new Map<string, string>();
  const links = new Set<string>();
  const added: { title: string; body: string; confidence?: number | null }[] = [];
  const key = (a: string, b: string) => [a, b].sort().join("|");
  let seq = rows.length;
  const hooks: FlowHooks = {
    rows: () => rows.map((r) => ({ ...r, deg: [...links].filter((k) => k.split("|").includes(r.id)).length })),
    aiContext: (id) => ({ title: id, body: "", refs: [], source: "none" }),
    applyBodies: async (m) => {
      for (const [k, v] of m) {
        applied.set(k, v);
        const r = rows.find((x) => x.id === k);
        if (r) r.body = v;
      }
      return m.size;
    },
    linked: (a, b) => links.has(key(a, b)),
    links: () => [...links].map((k) => k.split("|") as [string, string]),
    addNode: async (title, body, _near, confidence) => {
      seq++;
      rows.push(row(title, true, body, "note", seq));
      added.push({ title, body, confidence });
      return title;
    },
    addLink: async (a, b) => {
      if (a === b || links.has(key(a, b))) return false;
      links.add(key(a, b));
      return true;
    },
  };
  const result: RunResult = { added: [], filled: [], links: 0, failed: 0, lines: [] };
  let stop = false;
  const ctx: RunCtx = { hooks, stopped: () => stop, request: () => "r", progress: () => {}, result };
  return { ctx, applied, result, links, rows, added, stopAfter: () => (stop = true) };
}

describe("流程：補齊簡短內文", () => {
  const fill = flowById("fill")!;
  // 用大括號：beforeEach 回傳的函式會被當成清理函式在測試後呼叫
  beforeEach(() => {
    vi.mocked(chatStream).mockReset().mockImplementation(async () => "補好的內文，比原本完整很多。");
  });

  it("只處理 AI 建立、內文簡短的一般節點（不碰使用者寫的、程式碼、文件）", async () => {
    const rows = [row("a", true, "短"), row("b", false, "使用者寫的短內文"), row("c", true, "x", "code"), row("d", true, "x", "file"), row("e", true, "很長".repeat(50))];
    const { ctx, applied, result } = setup(rows);
    expect(fill.check(ctx.hooks)).toBeNull();
    await fill.run(ctx, clampParams(fill, {}));
    expect([...applied.keys()]).toEqual(["a"]);
    expect(result.filled).toEqual(["a"]);
  });

  it("沒有可處理的節點時不能開始", () => {
    const { ctx } = setup([row("b", false, "短")]);
    expect(fill.check(ctx.hooks)?.key).toBe("auto.f.fill.none");
  });

  it("最多處理幾個節點", async () => {
    const { ctx, applied } = setup(["a", "b", "c"].map((id) => row(id, true, "短")));
    await fill.run(ctx, { max: 2 });
    expect(applied.size).toBe(2);
  });

  it("增強補齊：出題、逐題回答、整理成大綱；一題都答不出來的節點不覆蓋、算失敗", async () => {
    vi.mocked(chatJson).mockReset().mockResolvedValue({ questions: ["為什麼？", "怎麼做？"] });
    vi.mocked(chatStream)
      .mockReset()
      // 整合時回大綱；節點 b 的題目都答不出來
      .mockImplementation(async (...args: unknown[]) => {
        const msgs = args[0] as { content: string }[];
        if (msgs[0].content.includes("大綱")) return "【重點】\n・補充";
        return msgs[1].content.startsWith("筆記標題：b\n") ? "（無法回答）" : "這是回答。";
      });
    const { ctx, applied, result } = setup([row("a", true, "短"), row("b", true, "短")]);
    await fill.run(ctx, clampParams(fill, { mode: 1, boost: 2 }));
    expect(applied.get("a")).toBe("【重點】\n・補充");
    expect(applied.has("b")).toBe(false);
    expect(result.failed).toBe(1);
    // 每個節點：出題 1 次＋回答 2 次（＋整合 1 次）
    expect(vi.mocked(chatJson)).toHaveBeenCalledTimes(2);
    vi.mocked(chatJson).mockReset().mockResolvedValue({});
  });

  it("併發：同時送出好幾個，全部補完", async () => {
    let running = 0;
    let peak = 0;
    vi.mocked(chatStream).mockImplementation(async () => {
      peak = Math.max(peak, ++running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return "補好的內文，比原本完整很多。";
    });
    const { ctx, applied } = setup(["a", "b", "c", "d", "e"].map((id) => row(id, true, "短")));
    ctx.parallel = 3;
    await fill.run(ctx, clampParams(fill, {}));
    expect(peak).toBe(3);
    expect(applied.size).toBe(5);
  });

  it("停止後不再呼叫 AI，已完成的保留", async () => {
    const { ctx, applied, stopAfter } = setup(["a", "b", "c"].map((id) => row(id, true, "短")));
    vi.mocked(chatStream).mockImplementationOnce(async () => {
      stopAfter();
      return "第一個補好了，內容完整。";
    });
    await fill.run(ctx, { max: 10 });
    expect(chatStream).toHaveBeenCalledTimes(1);
    expect([...applied.keys()]).toEqual(["a"]);
  });
});

describe("流程：演化資料", () => {
  const evolve = flowById("evolve")!;
  /** AI 的回答：依呼叫順序給；補內文的呼叫一律回長內文 */
  function aiReplies(expand: string[]) {
    let i = 0;
    vi.mocked(chatStream).mockReset().mockImplementation(async (_m, _cb, opt) => (opt?.feature === "evolve" ? (expand[i++] ?? "") : "補好的完整內文，".repeat(10)));
  }

  it("一輪一輪往外長：新節點連到展開的節點，第二輪只展開新節點，長不出來就停", async () => {
    aiReplies([
      // 第 1 輪展開「根」：兩個新節點，一個有連結、一個沒寫連結（會自動連回去）
      "@節點 子甲｜甲的說明｜N-01\n@節點 子乙｜乙的說明｜N-01\n@連結 子甲｜N-01｜屬於\n",
      // 第 2 輪展開「子甲」：重複的標題略過，新的一個
      "@節點 根｜重複｜N-02\n@節點 孫丙｜丙的說明｜N-02\n",
      // 第 2 輪展開「子乙」：沒有新東西
      "",
      // 第 3 輪展開「孫丙」：沒有新東西 → 飽和
      "",
    ]);
    const { ctx, result, links } = setup([row("根", false, "使用者寫的內容", "note", 1)]);
    await evolve.run(ctx, clampParams(evolve, { rounds: 5, angles: false }));
    expect(result.added).toEqual(["子甲", "子乙", "孫丙"]);
    expect(links.has("子甲|根") && links.has("子乙|根") && links.has("子甲|孫丙")).toBe(true);
    expect(result.links).toBe(3);
    // 新節點內文簡短，每輪結束後補齊
    expect(result.filled.sort()).toEqual(["子乙", "子甲", "孫丙"].sort());
    expect(result.lines[result.lines.length - 1]).toBe(t("auto.ev.saturated"));
    expect(result.lines.length).toBe(4);
  });

  it("總共最多新增幾個", async () => {
    aiReplies(["@節點 一｜x｜N-01\n@節點 二｜x｜N-01\n@節點 三｜x｜N-01\n"]);
    const { ctx, result } = setup([row("根", false, "內容", "note", 1)]);
    await evolve.run(ctx, clampParams(evolve, { rounds: 3, maxNew: 2, fill: false }));
    expect(result.added.length).toBe(2);
    expect(result.lines[result.lines.length - 1]).toBe(t("auto.ev.cap", { n: 2 }));
  });

  it("併發：同時展開好幾個節點，總數上限照樣準，同時長出的同名概念不會重複建立", async () => {
    let running = 0;
    let peak = 0;
    let calls = 0;
    vi.mocked(chatStream)
      .mockReset()
      .mockImplementation(async (_msgs, _cb, opt) => {
        if (opt?.feature !== "evolve") return "補好的完整內文，".repeat(10);
        // 依開始的順序：先展開甲根、再展開乙根
        const who = calls++ % 2 ? "乙" : "甲";
        peak = Math.max(peak, ++running);
        await new Promise((r) => setTimeout(r, 5));
        running--;
        return `@節點 共同｜大家都會想到｜N-01\n@節點 ${who}的子｜說明｜N-01\n`;
      });
    const { ctx, result } = setup([row("甲根", false, "內容", "note", 1), row("乙根", false, "內容", "note", 2)]);
    ctx.parallel = 3;
    await evolve.run(ctx, clampParams(evolve, { rounds: 1, maxNew: 10, fill: false }));
    expect(peak).toBe(2);
    expect(result.added.filter((x) => x === "共同")).toHaveLength(1);
    expect(result.added.sort()).toEqual(["乙的子", "共同", "甲的子"].sort());

    const cap = setup([row("甲根", false, "內容", "note", 1), row("乙根", false, "內容", "note", 2)]);
    cap.ctx.parallel = 3;
    await evolve.run(cap.ctx, clampParams(evolve, { rounds: 1, maxNew: 3, fill: false }));
    expect(cap.result.added.length).toBe(3);
  });

  it("不展開程式碼與文件節點；全是這類時不能開始", () => {
    const { ctx } = setup([row("c", false, "x", "code"), row("d", false, "x", "file")]);
    expect(evolve.check(ctx.hooks)?.key).toBe("auto.f.evolve.none");
  });
});

describe("流程：線索推理", () => {
  const clue = flowById("clue")!;
  // 甲群 a-b-c，乙群 x-y：a 與 c 有共同鄰居 b；a 與 x 在不同群
  const graph = () => {
    const s = setup(["a", "b", "c", "x", "y"].map((id, i) => row(id, false, ["蘋果", "香蕉", "葡萄", "鐵軌", "火車"][i], "note", i + 1)));
    return s;
  };
  async function linkAll(h: FlowHooks, pairs: [string, string][]) {
    for (const [a, b] of pairs) await h.addLink(a, b, "");
  }

  it("成立而且信心夠的建立「🔍 發現」節點並連到兩端；信心不足的不建立", async () => {
    const s = graph();
    await linkAll(s.ctx.hooks, [["a", "b"], ["b", "c"], ["x", "y"]]);
    let i = 0;
    vi.mocked(chatJson).mockReset().mockImplementation(async () => {
      i++;
      if (i === 1) return { related: true, confidence: 0.8, title: "甲丙同源", finding: "兩者都來自乙。", why: "共同來源" };
      if (i === 2) return { related: true, confidence: 0.3, title: "弱", finding: "牽強。", why: "x" };
      return { related: false };
    });
    await clue.run(s.ctx, clampParams(clue, { review: false, pairs: 5, minConf: 60 }));
    expect(s.added.map((a) => a.title)).toEqual(["🔍 甲丙同源"]);
    expect(s.added[0].confidence).toBe(0.8);
    expect(s.added[0].body).toContain("兩者都來自乙。");
    const [end1, d, end2] = s.result.chains![0].ids;
    expect(d).toBe("🔍 甲丙同源");
    expect(s.ctx.hooks.linked(d, end1) && s.ctx.hooks.linked(d, end2)).toBe(true);
    // 共同鄰居最多的一對先判斷：a 與 c（共同鄰居 b）
    expect([end1, end2].sort()).toEqual(["a", "c"]);
    expect(s.result.links).toBe(2);
    expect(s.result.lines.some((l) => l.includes("1"))).toBe(true);
  });

  it("全部判斷完，只建立信心最高的幾個", async () => {
    const s = graph();
    await linkAll(s.ctx.hooks, [["a", "b"], ["b", "c"], ["x", "y"]]);
    const conf = [0.75, 0.95, 0.85, 0.9];
    let i = 0;
    vi.mocked(chatJson).mockReset().mockImplementation(async () => {
      const c = conf[i++];
      return c ? { related: true, confidence: c, title: `發現${c}`, finding: "f", why: "w" } : { related: false };
    });
    await clue.run(s.ctx, clampParams(clue, { review: false, pairs: 10, maxFind: 2 }));
    expect(s.added.map((a) => a.title)).toEqual(["🔍 發現0.95", "🔍 發現0.9"]);
  });

  it("已經有「發現」節點連著兩端的那一對，下次不再判斷", async () => {
    const s = graph();
    await linkAll(s.ctx.hooks, [["a", "b"], ["b", "c"], ["x", "y"]]);
    await s.ctx.hooks.addNode("🔍 舊發現", "", null);
    await linkAll(s.ctx.hooks, [["🔍 舊發現", "a"], ["🔍 舊發現", "c"]]);
    const asked: string[] = [];
    vi.mocked(chatJson).mockReset().mockImplementation(async (m) => {
      asked.push(String(m[1].content));
      return { related: false };
    });
    await clue.run(s.ctx, clampParams(clue, { review: false, pairs: 20 }));
    expect(asked.some((q) => q.includes("N-01｜a") && q.includes("N-03｜c"))).toBe(false);
    expect(asked.some((q) => q.includes("舊發現"))).toBe(false);
  });

  it("只從激活的節點出發但沒有激活的節點時，不呼叫 AI", async () => {
    const s = graph();
    vi.mocked(chatJson).mockReset();
    await clue.run(s.ctx, clampParams(clue, { activeOnly: true }));
    expect(chatJson).not.toHaveBeenCalled();
    expect(s.result.lines.length).toBe(1);
  });
});

describe("參數", () => {
  it("超出範圍、不是數字時改成範圍內或預設值", () => {
    const fill = flowById("fill")!;
    expect(clampParams(fill, { max: "999" })).toEqual({ max: 200, mode: 0, boost: 3 });
    expect(clampParams(fill, { max: "0", boost: "15" })).toEqual({ max: 1, mode: 0, boost: 10 });
    expect(clampParams(fill, { max: "abc", mode: "1" })).toEqual({ max: 50, mode: 1, boost: 3 });
    expect(clampParams(fill, {})).toEqual({ max: 50, mode: 0, boost: 3 });
  });
  it("勾選框參數是 0／1", () => {
    const evolve = flowById("evolve")!;
    expect(clampParams(evolve, { angles: false, fill: true })).toMatchObject({ angles: 0, fill: 1 });
    expect(clampParams(evolve, {})).toMatchObject({ angles: 1, fill: 1, rounds: 3, boost: 3 });
    // 補齊方式是下拉選單：0 不補、1 一般、2 增強
    expect(clampParams(evolve, { fill: "2" })).toMatchObject({ fill: 2 });
    expect(clampParams(evolve, { fill: false })).toMatchObject({ fill: 0 });
  });
});

describe("授權", () => {
  it("授權、取消授權、刪除分頁時清掉", () => {
    expect(isAuthorized("t1")).toBe(false);
    setAuthorized("t1", true);
    setAuthorized("t2", true);
    expect(isAuthorized("t1")).toBe(true);
    setAuthorized("t1", false);
    expect(isAuthorized("t1")).toBe(false);
    forgetTab("t2");
    expect(isAuthorized("t2")).toBe(false);
    expect(isAuthorized(null)).toBe(false);
  });
});

describe("流程：演化資料的聯想實驗", () => {
  const evolve = flowById("evolve")!;
  const base = { rounds: 1, angles: false, fill: false };
  /** 把文字切成一個字一個 token；title 的第一個字附上候選 */
  const toks = (text: string, alts: Record<string, [string, number][]>) => [...text].map((ch) => ({ token: ch, alts: alts[ch] ?? [[ch, -0.01]] }));
  beforeEach(() => {
    vi.mocked(chatStream).mockReset();
    vi.mocked(chatJson).mockReset();
    vi.mocked(chatLogprobs).mockReset();
  });

  it("猶豫處分岔：主要展開照常，另外以差點寫出的字開頭多長一個", async () => {
    const text = "@節點 甲子｜說明｜N-01\n";
    vi.mocked(chatLogprobs).mockResolvedValue({ text, tokens: toks(text, { 甲: [["甲", -0.3], ["乙", -1.6], ["，", -1.0]] }) });
    vi.mocked(chatStream).mockImplementation(async (m) => (m[1].content.includes("「乙」") ? "@節點 乙丑｜說明｜N-01\n" : ""));
    const { ctx, result } = setup([row("根", false, "內容", "note", 1)]);
    await evolve.run(ctx, clampParams(evolve, { ...base, xBranch: true }));
    expect(result.added).toEqual(["甲子", "乙丑"]);
    expect(result.lines).toContain(t("auto.x.branch.line", { a: 1, n: 1 }) + t("auto.x.list", { list: "乙丑" }));
  });

  it("猶豫處分岔：服務沒給候選機率時照常展開，報告寫明略過", async () => {
    vi.mocked(chatLogprobs).mockResolvedValue({ text: "@節點 甲子｜說明｜N-01\n", tokens: null });
    const { ctx, result } = setup([row("根", false, "內容", "note", 1)]);
    await evolve.run(ctx, clampParams(evolve, { ...base, xBranch: true }));
    expect(result.added).toEqual(["甲子"]);
    expect(result.lines).toContain(t("auto.x.branch.unsupported"));
  });

  it("遠親聯想：沒有嵌入模型時略過；有的話把遠親放進提示詞", async () => {
    vi.mocked(chatStream).mockResolvedValue("");
    const rows = ["根", "近1", "近2", "遠親", "遠2", "遠3", "遠4", "遠5", "遠6", "遠7", "遠8"].map((id, i) => row(id, false, "內容", "note", i + 1));
    const a = setup(rows.map((r) => ({ ...r })));
    await evolve.run(a.ctx, clampParams(evolve, { ...base, xFar: true }));
    expect(a.result.lines).toContain(t("auto.x.far.noModel"));

    const b = setup(rows.map((r) => ({ ...r })));
    // 「根」和「近」很像、和「遠親」有點像、和其他不像
    const vec: Record<string, number[]> = { 根: [1, 0], 近1: [1, 0], 近2: [0.99, 0.14], 遠親: [0.8, 0.6] };
    b.ctx.hooks.canEmbed = () => true;
    b.ctx.hooks.embed = async (items) => items.map((x) => vec[x.title] ?? [0, 1]);
    await evolve.run(b.ctx, clampParams(evolve, { ...base, xFar: true }));
    const first = vi.mocked(chatStream).mock.calls.find((c) => c[0][1].content.includes("N-01｜根"))!;
    expect(first[0][1].content).toContain("遠親");
  });

  it("發散再收斂：點子去掉和既有標題重複的，放進展開的提示詞；報告算出採用幾個", async () => {
    vi.mocked(chatJson).mockResolvedValue({ ideas: ["根", "量子", "詩歌"] });
    vi.mocked(chatStream).mockImplementation(async (m) => (m[1].content.includes("量子") ? "@節點 量子糾纏｜說明｜N-01\n" : ""));
    const { ctx, result } = setup([row("根", false, "內容", "note", 1)]);
    await evolve.run(ctx, clampParams(evolve, { ...base, xDiverge: true }));
    const prompt = vi.mocked(chatStream).mock.calls[0][0][1].content;
    expect(prompt).toContain("量子");
    expect(prompt).not.toContain("「根」");
    expect(result.added).toEqual(["量子糾纏"]);
    expect(result.lines).toContain(t("auto.x.div.line", { i: 3, k: 2, n: 1 }) + t("auto.x.list", { list: "量子糾纏" }));
  });

  it("不勾實驗時不多呼叫 AI", async () => {
    vi.mocked(chatStream).mockResolvedValue("");
    const { ctx } = setup([row("根", false, "內容", "note", 1)]);
    await evolve.run(ctx, clampParams(evolve, base));
    expect(chatJson).not.toHaveBeenCalled();
    expect(chatLogprobs).not.toHaveBeenCalled();
    expect(chatStream).toHaveBeenCalledTimes(1);
  });
});

describe("基本設定／進階設定", () => {
  it("演化資料的聯想實驗放在進階設定頁，其他流程沒有進階頁", () => {
    const evolve = flowById("evolve")!;
    expect(evolve.modes).toBeTruthy();
    expect(evolve.params.filter((p) => p.advanced).map((p) => p.id)).toEqual(["xBranch", "xFar", "xDiverge"]);
    // 進階參數照樣經過 clampParams（兩頁的參數都會生效）
    expect(clampParams(evolve, { xFar: true })).toMatchObject({ xBranch: 0, xFar: 1, xDiverge: 0, rounds: 3 });
    for (const id of ["clue", "fill"]) expect(flowById(id)!.params.some((p) => p.advanced)).toBe(false);
  });
});

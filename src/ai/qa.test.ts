import { describe, expect, it } from "vitest";
import type { Node, Relation } from "../data/types";
import { bodyMatcher, buildQaPrompt, checkAnswer, grams, parseAnswer, retrieve, scopeContext, splitCites } from "./qa";

const node = (id: string, seq: number, title: string, body = ""): Node => ({
  id, tab_id: "t", seq, type: "note", title, body, color: null, x: 0, y: 0, pinned: false,
  created_by: "human", ai_model: null, confidence: null, created_at: 0, updated_at: 0,
});
const rel = (from_id: string, to_id: string, note = ""): Relation => ({
  id: from_id + to_id, tab_id: "t", from_id, to_id, type: "related", note, created_by: "human",
  ai_model: null, confidence: null, created_at: 0, updated_at: 0,
});

describe("grams", () => {
  it("中文兩兩一組、英數取整個詞", () => {
    expect([...grams("烤溫風險 GPU")]).toEqual(["gpu", "烤溫", "溫風", "風險"]);
  });
});

describe("retrieve", () => {
  it("節點不多時全部給模型看", () => {
    const ns = [node("a", 1, "甲"), node("b", 2, "乙")];
    expect(retrieve("隨便", ns, [])).toEqual(ns);
  });

  it("節點多時依相關度挑選，並補上相鄰節點", () => {
    const ns = Array.from({ length: 60 }, (_, i) => node(`n${i}`, i + 1, `雜項${i}`, "無關內容"));
    ns[10] = node("risk", 11, "烤溫風險", "烤溫升高影響蛋糕高度");
    ns[20] = node("usd", 21, "鮮奶油計量", "夾層甜度");
    const rs = [rel("risk", "usd"), rel("n1", "n2")];
    const got = retrieve("烤溫風險會怎麼影響高度？", ns, rs).map((n) => n.id);
    expect(got).toContain("risk");
    expect(got).toContain("usd"); // 相鄰節點
    expect(got.length).toBeLessThanOrEqual(30);
  });
});

describe("buildQaPrompt / parseAnswer", () => {
  const a = node("a", 3, "烤溫風險", "升溫 5% 高度減少 1.2 公分");
  const b = node("b", 7, "夾層甜度", "以鮮奶油計量");
  it("提示詞列出編號、內容、出處與關聯", () => {
    const m = buildQaPrompt("烤溫？", [{ node: a, cites: ["食譜.pdf p.3"] }, { node: b, cites: [] }], [rel("a", "b", "計量方式")]);
    expect(m[1].content).toContain("N-03｜烤溫風險｜升溫 5% 高度減少 1.2 公分｜出處：食譜.pdf p.3");
    expect(m[1].content).toContain("N-03 — N-07（計量方式）");
  });

  it("解析：編號對應回 id，答案裡的 [N-xx] 也算用到，略過沒給過的編號", () => {
    const r = parseAnswer({ answer: "會減少約 1.2 公分 [N-03]，因為甜度以鮮奶油計量 [N-07]。", nodes: ["N-99"], path: ["N-07", "N-3", "N-07"], confidence: 0.8 }, [a, b]);
    expect(r.path).toEqual(["b", "a"]);
    expect(r.used).toEqual(["b", "a"]);
    expect(r.confidence).toBe(0.8);
    expect(r.why).toEqual(["", ""]);
  });

  it("解析：路徑可以是 {id, why}，保留每一步的理由", () => {
    const r = parseAnswer({ answer: "x", path: [{ id: "N-03", why: "問的是烤溫" }, { id: "N-07", why: "甜度以鮮奶油計" }, { id: "N-03" }] }, [a, b]);
    expect(r.path).toEqual(["a", "b"]);
    expect(r.why).toEqual(["問的是烤溫", "甜度以鮮奶油計"]);
  });

  it("回覆格式不對時仍然回傳可顯示的內容", () => {
    expect(parseAnswer(null, [a])).toEqual({ answer: "（模型沒有回答）", used: [], path: [], why: [], confidence: null });
  });
});

describe("checkAnswer", () => {
  const bySeq = new Map([["N-03", "a"], ["N-07", "b"]]);
  const text: Record<string, string> = { a: "烤溫風險｜烤溫升高 5% 蛋糕高度減少 1.2 公分", b: "夾層甜度｜以鮮奶油計量，占 80%" };
  const check = (ans: string) => checkAnswer(ans, bySeq, (id) => text[id]);

  it("數字都找得到時沒有問題（標記在句號前後都可以）", () => {
    expect(check("烤溫升高 5% 會讓蛋糕高度減少 1.2 公分 [N-03]。夾層甜度占 80%。[N-07]")).toEqual([]);
  });

  it("找不到的數字、沒標出處的數字都會列出", () => {
    const r = check("升溫 5% 會讓蛋糕高度減少 3.5 公分 [N-03]。整體含水量為 42%。");
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ missing: ["3.5"], uncited: false });
    expect(r[1]).toMatchObject({ sentence: "整體含水量為 42%。", uncited: true });
  });

  it("引用和句子幾乎無關時標為可疑", () => {
    const r = check("店家計畫在歐洲設立新的烘焙教室並招募烘焙師 [N-07]");
    expect(r[0]).toMatchObject({ weak: true, missing: [] });
  });
});

describe("scopeContext", () => {
  // a — b — c — d，另外 e 單獨
  const ns = [node("a", 1, "草莓蛋糕"), node("b", 2, "砂糖用量"), node("c", 3, "含水量"), node("d", 4, "甜度"), node("e", 5, "草莓")];
  const rs = [rel("a", "b"), rel("b", "c"), rel("c", "d")];

  it("激活節點加上 1 層或 2 層相連的節點", () => {
    const s1 = scopeContext("糖量", ["a"], ns, rs, 1);
    expect(s1.nodes.map((n) => n.id)).toEqual(["a", "b"]);
    const s2 = scopeContext("糖量", ["a"], ns, rs, 2);
    expect(s2.nodes.map((n) => n.id)).toEqual(["a", "b", "c"]);
    expect([...s2.depth]).toEqual([["a", 0], ["b", 1], ["c", 2]]);
  });

  it("超過上限時先捨棄遠的，激活節點一定保留", () => {
    const s = scopeContext("", ["a", "d"], ns, rs, 2, 3);
    expect(s.nodes.map((n) => n.id)).toEqual(["a", "d", "b"]);
    expect(s.dropped).toBe(1);
    expect(s.depth.has("c")).toBe(false);
  });

  it("同一層依和問題的相關度排序", () => {
    const star = [node("x", 1, "中心"), node("p", 2, "天氣"), node("q", 3, "含水量變化")];
    const s = scopeContext("含水量為什麼上升", ["x"], star, [rel("x", "p"), rel("x", "q")], 1, 2);
    expect(s.nodes.map((n) => n.id)).toEqual(["x", "q"]);
  });

  it("提示詞：激活節點標 ★ 並給完整內文，第 2 層只給開頭", () => {
    const long = node("a", 1, "草莓蛋糕", "很長".repeat(300));
    const m = buildQaPrompt("?", [{ node: long, cites: ["食譜 p.2"], depth: 0 }, { node: { ...long, id: "z", seq: 3 }, cites: [], depth: 2 }], []);
    expect(m[1].content).toContain("★N-01｜草莓蛋糕｜" + "很長".repeat(300) + "｜出處：食譜 p.2");
    expect(m[1].content).toContain("N-03｜草莓蛋糕｜" + "很長".repeat(75) + "…\n");
    expect(m[1].content).toContain("標 ★ 的是使用者指定要聚焦的筆記");
  });
});

describe("splitCites", () => {
  it("把寫在一起的引用拆開，單一引用不變", () => {
    expect(splitCites("風險降低 [N-09, N-20、N-4]。另見 [N-03]")).toBe("風險降低 [N-09][N-20][N-04]。另見 [N-03]");
  });
});

describe("程式碼、文件節點的編號", () => {
  const n1 = node("n", 1, "筆記");
  const c1 = { ...node("c", 1, "計算含水", "def margin(): ..."), type: "code" };
  const d1 = { ...node("d", 1, "食譜.pdf", "甜度 120 公分"), type: "file" };

  it("提示詞用各自的前綴，回答的引用對得回正確的節點", () => {
    const p = buildQaPrompt("Q", [n1, c1, d1].map((x) => ({ node: x, cites: [] })), []);
    const user = p[p.length - 1].content;
    expect(user).toContain("N-01｜筆記");
    expect(user).toContain("C-01｜計算含水");
    expect(user).toContain("D-01｜食譜.pdf");
    const a = parseAnswer({ answer: "甜度 120 公分 [D-01]，算法見 [C-01]", nodes: ["N-01"], path: [{ id: "D-01", why: "" }, "c-1"] }, [n1, c1, d1]);
    expect(a.path).toEqual(["d", "c"]);
    expect(a.used).toEqual(["n", "d", "c"]);
  });

  it("檢查引用與拆開寫在一起的引用都認得 C、D", () => {
    expect(splitCites("見 [C-1, D-02]")).toBe("見 [C-01][D-02]");
    const index = new Map([["D-01", "d"]]);
    expect(checkAnswer("甜度 120 公分 [D-01]。", index, () => "甜度 120 公分")).toEqual([]);
    expect(checkAnswer("甜度 130 公分 [D-01]。", index, () => "甜度 120 公分")[0].missing).toEqual(["130"]);
  });
});

describe("bodyMatcher", () => {
  // 和「把內文拆成片段再跟問題取交集」算出來的一樣
  const slow = (q: Set<string>, body: string) => [...grams(body)].filter((g) => q.has(g)).length;
  it("和拆片段取交集的數量相同", () => {
    const qs = ["烤溫風險會怎麼影響高度？", "Node.js 和 C++ 哪個快", "貓 狗 test-case v2.0"];
    const bodies = ["烤溫上升時，烘焙師的失誤會增加；風險在於波動。", "I use node.js and c++ daily. NODE.JS rocks", "一隻貓。狗狗很可愛 test-case v2.0 testing", "", "完全無關的內容 abc"];
    for (const qt of qs) {
      const q = grams(qt);
      const m = bodyMatcher(q);
      for (const b of bodies) expect(m(b)).toBe(slow(q, b));
    }
  });
});

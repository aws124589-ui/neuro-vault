import { describe, expect, it } from "vitest";
import { type DraftNode, GraphStreamParser, type StreamEvent, withGraphRules } from "./graph-stream";

const nodes = [
  { id: "n2", type: "note", seq: 2, title: "砂糖用量" },
  { id: "n3", type: "note", seq: 3, title: "出爐時間" },
  { id: "n4", type: "note", seq: 4, title: "膨脹度" },
  { id: "n10", type: "note", seq: 10, title: "含水量" },
];
// 砂糖用量—含水量 已經有關係
const linked = (a: string, b: string) => [a, b].sort().join() === ["n10", "n2"].sort().join();

/** 把文字切成隨機長度的片段餵入，模擬串流 */
function run(text: string, seed = 7, drafts?: DraftNode[]) {
  const p = new GraphStreamParser({ nodes, linked, drafts });
  const ev: StreamEvent[] = [];
  let i = 0;
  let r = seed;
  while (i < text.length) {
    r = (r * 1103515245 + 12345) % 2147483648;
    const n = 1 + (r % 6);
    ev.push(...p.feed(text.slice(i, i + n)));
    i += n;
  }
  ev.push(...p.end());
  const text2 = ev.filter((e) => e.type === "text").map((e) => (e as { text: string }).text).join("");
  return { p, ev, text: text2 };
}

// 實測時模型的輸出（Qwen3.8-27B）
const SAMPLE = `草莓蛋糕出爐延遲將導致砂糖用量無法如期下降 [N-02] [N-10]。
@節點 口感優勢延後｜砂糖用量降幅未兌現｜N-02, N-10

由於目前試做膨脹度僅 78%，若膨脹度未達標，出爐將延後一季 [N-03] [N-04]。
@節點 膨脹度瓶頸｜膨脹度未達標致延遲｜N-03, N-04
@連結 膨脹度瓶頸｜口感優勢延後｜延遲導致口感優勢延後
@連結 N-02｜N-10｜糖量降影響含水量
@路徑 N-04→N-03→N-02→N-10`;

describe("GraphStreamParser", () => {
  it("把回答文字和標記分開，不論片段怎麼切結果都一樣", () => {
    for (const seed of [1, 7, 99]) {
      const { text } = run(SAMPLE, seed);
      expect(text).toBe("草莓蛋糕出爐延遲將導致砂糖用量無法如期下降 [N-02] [N-10]。\n\n由於目前試做膨脹度僅 78%，若膨脹度未達標，出爐將延後一季 [N-03] [N-04]。\n");
    }
  });

  it("草稿節點附上依據的連結；既有節點之間已有的關係不重複", () => {
    const { ev } = run(SAMPLE);
    const kinds = ev.filter((e) => e.type !== "text").map((e) => (e.type === "node" ? `節點:${e.node.title}` : e.type === "link" ? `連結:${JSON.stringify([e.link.a, e.link.b])}:${e.link.why}` : e.type === "path" ? `路徑:${e.ids.join(">")}` : e.type === "body" ? `內文:${e.id}` : `狀態:${e.status}`));
    expect(kinds).toEqual([
      "節點:口感優勢延後",
      '連結:[{"kind":"draft","key":"口感優勢延後"},{"kind":"node","id":"n2"}]:依據',
      '連結:[{"kind":"draft","key":"口感優勢延後"},{"kind":"node","id":"n10"}]:依據',
      "節點:膨脹度瓶頸",
      '連結:[{"kind":"draft","key":"膨脹度瓶頸"},{"kind":"node","id":"n3"}]:依據',
      '連結:[{"kind":"draft","key":"膨脹度瓶頸"},{"kind":"node","id":"n4"}]:依據',
      '連結:[{"kind":"draft","key":"膨脹度瓶頸"},{"kind":"draft","key":"口感優勢延後"}]:延遲導致口感優勢延後',
      "路徑:n4>n3>n2>n10",
    ]);
  });

  it("照抄格式範例的名稱（標題、title）不建草稿", () => {
    const p = new GraphStreamParser({ nodes, linked });
    const ev = [...p.feed("@節點 標題｜2～3 句說明｜N-04\n@node Title｜desc｜\n@節點 膨脹度門檻｜說明｜N-04\n"), ...p.end()];
    expect(ev.filter((e) => e.type === "node").map((e) => (e.type === "node" ? e.node.title : ""))).toEqual(["膨脹度門檻"]);
  });

  it("標記行在換行前不會被當成文字送出", () => {
    const p = new GraphStreamParser({ nodes, linked });
    expect(p.feed("答案。\n@節點 新概")).toEqual([{ type: "text", text: "答案。\n" }]);
    expect(p.feed("念｜說明｜N-04\n")).toMatchObject([{ type: "node", node: { title: "新概念", basis: ["n4"] } }, { type: "link" }]);
  });

  it("和既有節點同名的不新增；連到還沒出現的標題會等它出現", () => {
    const { ev, p } = run("@節點 膨脹度｜重複\n@連結 未來結論｜N-03｜先提到\n@節點 未來結論｜後出現｜\n@連結 不存在｜N-03｜x\n@亂寫\n");
    expect(ev.filter((e) => e.type === "node").map((e) => (e.type === "node" ? e.node.title : ""))).toEqual(["未來結論"]);
    expect(ev.filter((e) => e.type === "link")).toHaveLength(1);
    expect(p.unresolved()).toBe(1);
    expect(p.skipped).toBe(1);
  });

  it("略過 <think> 區塊", () => {
    const { text } = run("<think>\n先想想\n</think>\n正式回答。");
    expect(text).toBe("\n正式回答。");
  });
});

describe("問題解決：@問題／@原因／@解法／@狀態", () => {
  const PROBLEM = `蛋糕塌陷通常和溫度、攪拌有關。
@問題 蛋糕塌陷｜烤好後中間凹下去｜
@原因 烤箱溫度不準｜溫度偏低時結構撐不住｜蛋糕塌陷
@原因 預熱不夠｜還沒到溫就放進去｜烤箱溫度不準
@解法 買烤箱溫度計｜實際量溫度｜烤箱溫度不準
@cause Overmixing｜Too much air｜蛋糕塌陷
@狀態 蛋糕塌陷｜處理中
@狀態 買烤箱溫度計｜試過無效
@狀態 N-04｜亂寫`;

  it("建立有類型的節點，用有方向的關係連到上一層（新節點是起點）", () => {
    for (const seed of [1, 7, 99]) {
      const { ev, p } = run(PROBLEM, seed);
      const ns = ev.flatMap((e) => (e.type === "node" ? [`${e.node.type}:${e.node.title}:${e.node.hasParent}`] : []));
      expect(ns).toEqual(["question:蛋糕塌陷:false", "cause:烤箱溫度不準:true", "cause:預熱不夠:true", "solution:買烤箱溫度計:true", "cause:Overmixing:true"]);
      const ls = ev.flatMap((e) => (e.type === "link" && e.link.a.kind === "draft" && e.link.b.kind === "draft" ? [`${e.link.a.key}>${e.link.b.key}:${e.link.rel}`] : []));
      expect(ls).toEqual(["烤箱溫度不準>蛋糕塌陷:cause_of", "預熱不夠>烤箱溫度不準:cause_of", "買烤箱溫度計>烤箱溫度不準:solves", "overmixing>蛋糕塌陷:cause_of"]);
      const st = ev.flatMap((e) => (e.type === "status" && e.ref.kind === "draft" ? [`${e.ref.key}:${e.status}`] : []));
      expect(st).toEqual(["蛋糕塌陷:doing", "買烤箱溫度計:failed"]);
      expect(p.skipped).toBe(1); // 看不懂的狀態略過
    }
  });

  it("上一層還沒出現時等它出現；上一層是既有節點也可以；同名的節點照樣連到上一層", () => {
    const { ev } = run(`@原因 膨脹度太低｜試做膨脹度 78%｜出爐延後\n@問題 出爐延後｜可能延後一季｜\n@解法 膨脹度｜改良做法｜N-03`);
    const ls = ev.flatMap((e) => (e.type === "link" ? [`${JSON.stringify(e.link.a)}>${JSON.stringify(e.link.b)}:${e.link.rel}`] : []));
    expect(ls).toEqual([`{"kind":"draft","key":"膨脹度太低"}>{"kind":"draft","key":"出爐延後"}:cause_of`, `{"kind":"node","id":"n4"}>{"kind":"node","id":"n3"}:solves`]);
  });
});

describe("withGraphRules", () => {
  it("拿掉 JSON 要求，加上標記規則", () => {
    const m = withGraphRules([
      { role: "system", content: "你是助理。只輸出 JSON。" },
      { role: "user", content: "問題：x\n\n筆記：…\n\n請輸出 JSON：\n{...}" },
    ]);
    expect(m[0].content).toBe("你是助理。");
    expect(m[1].content).not.toContain("請輸出 JSON");
    expect(m[1].content).toContain("@節點 標題｜一句話說明｜依據的筆記編號");
    expect(m[1].content).toContain("@路徑");
    expect(m[1].content).toContain("[N-05]");
  });

  it("加上建圖強度（沒指定時是精簡，和以前的行為相同）", () => {
    const msgs = [{ role: "user" as const, content: "問題：x" }];
    expect(withGraphRules(msgs)[0].content).toContain("【建圖：精簡】");
    expect(withGraphRules(msgs, "normal")[0].content).toContain("【建圖：標準】");
    expect(withGraphRules(msgs, "rich")[0].content).toContain("【建圖：積極】");
  });
});

describe("對話：@內文 與延續草稿", () => {
  it("@內文 補進既有節點（編號或標題都可以）；對不上的略過", () => {
    const { ev, p } = run("好的。\n@內文 N-04｜試做膨脹度 78%，目標 85%。\n@內文 出爐時間｜若膨脹度不足會延後一季\n@內文 不存在｜x\n@內文 N-03｜\n");
    expect(ev.filter((e) => e.type === "body")).toEqual([
      { type: "body", id: "n4", text: "試做膨脹度 78%，目標 85%。" },
      { type: "body", id: "n3", text: "若膨脹度不足會延後一季" },
    ]);
    expect(p.skipped).toBe(2);
  });

  it("先前的草稿：可以被連到，同名不會重複長出來", () => {
    const prev: DraftNode[] = [{ key: "口感優勢", title: "口感優勢", body: "", basis: [] }];
    const { ev } = run("@節點 口感優勢｜重複｜N-02\n@連結 口感優勢｜N-04｜膨脹度影響\n", 7, prev);
    expect(ev.filter((e) => e.type === "node")).toHaveLength(0);
    const l = ev.find((e) => e.type === "link");
    expect(l && l.type === "link" && l.link.a).toEqual({ kind: "draft", key: "口感優勢" });
  });
});

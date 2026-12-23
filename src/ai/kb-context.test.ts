import { describe, expect, it } from "vitest";
import type { KbHit } from "../data/types";
import { dropKbSentences, kbCited, kbInline, kbPromptBlock, toPassages } from "./kb-context";

const hit = (p: Partial<KbHit>): KbHit => ({
  entry_id: "e",
  seq: 1,
  title: "書.pdf",
  text: "書.pdf\n〔p.3〕\n內容",
  score: 0.8,
  source_kind: "file",
  source_tab_id: null,
  source_node_id: null,
  source_label: null,
  source_uri: "C:/書.pdf",
  ...p,
});

describe("個人知識庫接進回答", () => {
  it("搜尋結果變成段落：拿掉標題與開頭的頁碼標記、記下位置，去掉太不相關的", () => {
    const ps = toPassages([hit({}), hit({ entry_id: "b", title: "蛋糕", text: "蛋糕\n打發", score: 0.7, source_kind: "node" }), hit({ entry_id: "c", score: 0.5 }), hit({ entry_id: "d", score: 0.3 })]);
    expect(ps.map((p) => [p.ref, p.loc, p.body])).toEqual([
      ["K1", "p.3", "內容"],
      ["K2", null, "打發"],
    ]);
    expect(kbPromptBlock(ps)).toContain("[K1]｜書.pdf p.3｜內容");
    expect(kbPromptBlock([])).toBe("");
  });

  it("段落跨頁時位置寫成範圍", () => {
    const [p] = toPassages([hit({ text: "書.pdf\n〔p.1〕\n甲\n〔p.2〕\n乙" })]);
    expect([p.loc, p.span, p.body]).toEqual(["p.1–2", { kind: "page", from: 1, to: 2 }, "甲\n〔p.2〕\n乙"]);
  });

  it("引用：各種寫法都認得；換成看得懂的出處，編出來的編號拿掉", () => {
    const ps = toPassages([hit({}), hit({ entry_id: "b", seq: 2, title: "蛋糕", text: "蛋糕\n打發", score: 0.75 })]);
    const text = "第一句[K2]。第二句［K1］，又一句 [K1, K-2]，亂編的 [K9]。";
    expect(kbCited(text, ps).map((p) => p.ref)).toEqual(["K2", "K1"]);
    expect(kbInline(text, ps)).toBe("第一句〔📚 蛋糕〕。第二句〔📚 書.pdf p.3〕，又一句 〔📚 書.pdf p.3、蛋糕〕，亂編的 。");
    // 節點的引用不受影響
    expect(kbInline("見 [N-05]", ps)).toBe("見 [N-05]");
  });

  it("數字檢查只看引用筆記的句子：引用知識庫的句子拿掉（標記在句號後面也算）", () => {
    expect(dropKbSentences("甜度 30%。[K1]\n糖量 20% [N-01]。")).toBe("\n糖量 20% [N-01]。");
  });
});

import { describe, expect, it } from "vitest";
import type { SearchHit } from "../data/types";
import { highlight, rankHits, snippet } from "./search-rank";

const hit = (node_id: string, title: string, body = "", tab_id = "t1", tab_position = 0, docs = ""): SearchHit => ({
  tab_id, tab_name: tab_id, tab_position, node_id, seq: 1, title, body, color: null, docs,
});

describe("rankHits", () => {
  it("依符合程度排序，目前分頁優先", () => {
    const r = rankHits(
      [
        hit("doc", "其他", "", "t1", 0, "AI 報告.pdf"),
        hit("body", "其他", "關於 AI"),
        hit("contains", "生成式 AI"),
        hit("prefix", "AI 倫理"),
        hit("exact", "ai"),
        hit("otherTab", "ai", "", "t2", 1),
      ],
      "AI",
      "t1",
    );
    expect(r.map((h) => h.node_id)).toEqual(["exact", "otherTab", "prefix", "contains", "body", "doc"]);
  });
});

describe("highlight / snippet", () => {
  it("標亮不分大小寫，並跳脫 HTML", () => {
    expect(highlight("<b>Deep</b> deep", "deep")).toBe("&lt;b&gt;<mark>Deep</mark>&lt;/b&gt; <mark>deep</mark>");
  });

  it("摘要取關鍵字前後的片段", () => {
    const body = "一".repeat(30) + "關鍵" + "二".repeat(50);
    const s = snippet(body, "關鍵");
    expect(s.startsWith("…")).toBe(true);
    expect(s.endsWith("…")).toBe(true);
    expect(s).toContain("<mark>關鍵</mark>");
    expect(snippet("沒有", "關鍵")).toBe("");
  });
});

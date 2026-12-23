import { describe, expect, it } from "vitest";
import { ACTION_IDS, SECTION_IDS } from "../app/registry-ids";
import { LANGS } from "../i18n";
import { helpDoc, helpHtml, helpItems, parseHelp, queryTerms, searchHelp } from "./index";

describe("說明 Q&A 文本", () => {
  it("每個語言都能解析，而且每條都有回答", () => {
    for (const { id } of LANGS) {
      const items = helpItems(id);
      expect(items.length).toBeGreaterThan(50);
      for (const it of items) {
        expect(it.q, `${id} ${it.id}`).not.toBe("");
        expect(it.a, `${id} ${it.id} 沒有回答`).not.toBe("");
        expect(it.keys.length, `${id} ${it.id} 沒有關鍵字`).toBeGreaterThan(0);
      }
    }
  });

  it("各語言的分類、條目 id、順序與功能都一致", () => {
    const shape = (l: (typeof LANGS)[number]["id"]) =>
      helpDoc(l).map((c) => ({ cat: c.id, items: c.items.map((i) => [i.id, i.refs.map((r) => `${r.kind}:${r.id}`).join(" ")]) }));
    const zh = shape("zh-TW");
    for (const { id } of LANGS) expect(shape(id), id).toEqual(zh);
  });

  it("每個功能與設定分類都至少有一條 Q&A 提到（新增功能時要補 Q&A）", () => {
    const refs = new Set(helpItems("zh-TW").flatMap((i) => i.refs.map((r) => `${r.kind}:${r.id}`)));
    const missing = [...ACTION_IDS.map((a) => `action:${a}`), ...SECTION_IDS.map((s) => `set:${s}`)].filter((r) => !refs.has(r));
    expect(missing).toEqual([]);
  });

  it("格式錯誤時丟出錯誤", () => {
    expect(() => parseHelp("## A {#a}\n### Q {#q}\n功能：action:nope\n答")).toThrow(/不認得/);
    expect(() => parseHelp("## A {#a}\n### Q {#a}\n答")).toThrow(/重複/);
    expect(() => parseHelp("### Q {#q}\n答")).toThrow(/不在任何分類/);
  });

  it("解析關鍵字、功能與回答", () => {
    const [c] = parseHelp("# 標題\n> 說明\n## 分類 {#c}\n### 問題？ {#c.q}\n關鍵字：甲、乙, 丙\n功能：action:doc set:ai\n第一行\n\n- 條列\n");
    expect(c).toMatchObject({ id: "c", title: "分類" });
    expect(c.items[0]).toEqual({
      id: "c.q",
      cat: "c",
      q: "問題？",
      keys: ["甲", "乙", "丙"],
      refs: [
        { kind: "action", id: "doc" },
        { kind: "set", id: "ai" },
      ],
      a: "第一行\n\n- 條列",
    });
  });
});

describe("搜尋", () => {
  it("中文切成兩字一組並略過常見問句用語", () => {
    expect(queryTerms("怎麼備份？")).toEqual(["備份"]);
    expect(queryTerms("API 金鑰存哪")).toEqual(["api", "金鑰", "鑰存", "存哪"]);
    expect(queryTerms("How do I export a backup")).toEqual(["export", "backup"]);
  });

  it("找得到對應的條目", () => {
    const top = (q: string, lang: "zh-TW" | "en" = "zh-TW") => searchHelp(q, { lang, limit: 3 }).map((i) => i.id);
    expect(top("怎麼備份")).toContain("backup.export");
    expect(top("忘記密碼")[0]).toBe("lock.forgot");
    expect(top("API 金鑰存在哪裡")[0]).toBe("ai.key");
    expect(top("ChatGPT 對話怎麼搬進來")).toContain("move.how");
    expect(top("forgot password", "en")[0]).toBe("lock.forgot");
    expect(searchHelp("")).toEqual([]);
  });
});

describe("回答轉成 HTML", () => {
  it("段落、條列、編號、粗體、代碼，並跳脫 HTML", () => {
    expect(helpHtml("第一行\n第二行\n\n- a **b**\n- `c`\n1. x\n<i>")).toBe(
      "<p>第一行<br>第二行</p><ul><li>a <b>b</b></li><li><code>c</code></li></ul><ol><li>x</li></ol><p>&lt;i&gt;</p>",
    );
  });
});

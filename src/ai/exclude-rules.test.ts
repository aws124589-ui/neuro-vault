import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import { buildRulesPrompt, parseRulesReply, RULES_TURNS, ruleIssue, stripThink } from "./exclude-rules";
import { setPromptOverrides } from "./prompts";

afterEach(() => {
  setLang("zh-TW");
  setPromptOverrides({});
});

describe("排除規則小幫手", () => {
  it("提示詞固定：帶著拒答句與目前的規則，不套用使用者的自訂", () => {
    setPromptOverrides({ "zh-TW": { "rules.system": "亂改的提示詞" } });
    const [sys, user] = buildRulesPrompt([{ role: "user", content: "不要同步草稿" }], ["drafts/", " "]);
    expect(sys.role).toBe("system");
    expect(sys.content).toContain("很抱歉，我只能回答排除規則有關的問題。");
    expect(sys.content).toContain("使用者目前的排除規則：\ndrafts/");
    expect(sys.content).not.toContain("亂改");
    expect(user).toEqual({ role: "user", content: "不要同步草稿" });
    expect(buildRulesPrompt([], [])[0].content).toContain("還沒有排除規則");
  });

  it("切成英文時用英文的提示詞與拒答句", () => {
    setLang("en");
    expect(buildRulesPrompt([], [])[0].content).toContain("Sorry, I can only answer questions about exclusion rules.");
  });

  it("只送最近幾則對話", () => {
    const turns = Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: String(i) }) as const);
    const msgs = buildRulesPrompt(turns, []);
    expect(msgs).toHaveLength(RULES_TURNS + 1);
    expect(msgs[msgs.length - 1].content).toBe("9");
  });

  it("回覆拆成說明與規則；沒有程式碼區塊時只有文字", () => {
    expect(parseRulesReply("<think>想一下</think>排除草稿與記錄檔。\n```text\ndrafts/\n\n*.log\n```\n")).toEqual({ text: "排除草稿與記錄檔。", rules: ["drafts/", "*.log"] });
    expect(parseRulesReply("很抱歉，我只能回答排除規則有關的問題。")).toEqual({ text: "很抱歉，我只能回答排除規則有關的問題。", rules: null });
    // 串流中：區塊還沒結束
    expect(parseRulesReply("說明\n```\ndrafts/\n*.l")).toEqual({ text: "說明", rules: ["drafts/", "*.l"] });
    expect(stripThink("<think>還在想")).toBe("");
  });

  it("標出不支援的寫法", () => {
    expect(ruleIssue("!keep.md")).toBe("neg");
    expect(ruleIssue("C:\\資料\\私人\\")).toBe("abs");
    expect(ruleIssue("^draft.*$")).toBe("regex");
    expect(["drafts/", "*.log", "draft.*", "報告(1).pdf", "c++/", "私人\\日記\\", "# 註解"].map(ruleIssue)).toEqual([null, null, null, null, null, null, null]);
  });
});

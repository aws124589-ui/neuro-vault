import { describe, expect, it } from "vitest";
import { buildAskPrompt, buildBodyPrompt, cleanBody } from "./body";

describe("buildBodyPrompt", () => {
  const refs = [{ label: "N-02", title: "砂糖用量", body: "糖量降低 35%", note: "減糖" }];

  it("空白內文：要求寫出內文，列出激活的參考筆記", () => {
    const m = buildBodyPrompt("草莓蛋糕", "", refs, "active");
    expect(m[1].content).toContain("目前內文：（空白）");
    expect(m[1].content).toContain("使用者指定（激活）的參考筆記");
    expect(m[1].content).toContain("N-02｜砂糖用量｜糖量降低 35%｜關係：減糖");
    expect(m[1].content).toContain("請為這則筆記寫出內文");
  });

  it("已有內文：要求保留事實並補齊；沒有參考時只依標題", () => {
    const m = buildBodyPrompt("草莓蛋糕", "手工蛋糕", [], "none");
    expect(m[1].content).toContain("請保留目前內文的所有事實");
    expect(m[1].content).toContain("沒有參考筆記，請只依標題推理");
    expect(m[1].content).not.toContain("提到參考筆記時");
  });
});

describe("cleanBody", () => {
  it("去掉 Markdown、前言、思考區塊與外層引號", () => {
    expect(cleanBody("<think>想</think>以下是內文：\n## 重點\n**草莓蛋糕**是甜點。\n- 減糖\n- 出爐")).toBe("重點\n草莓蛋糕是甜點。\n・減糖\n・出爐");
    expect(cleanBody("「一段內文。」")).toBe("一段內文。");
  });
});

describe("buildAskPrompt", () => {
  it("帶入筆記內文、參考筆記與問題，並要求不要編造", () => {
    const m = buildAskPrompt("含水量", "2025 年含水量 52%", [{ label: "N-02", title: "砂糖用量", body: "每百克 0.52 匙" }], "linked", "糖量下降會怎樣？");
    expect(m[1].content).toContain("筆記內文：2025 年含水量 52%");
    expect(m[1].content).toContain("和這則筆記相連的筆記：\nN-02｜砂糖用量｜每百克 0.52 匙");
    expect(m[1].content).toContain("問題：糖量下降會怎樣？");
    expect(m[1].content).toContain("不要自己編");
  });

  it("沒有參考筆記時不列出參考區", () => {
    expect(buildAskPrompt("A", "", [], "none", "Q")[1].content).not.toContain("參考筆記：");
  });
});

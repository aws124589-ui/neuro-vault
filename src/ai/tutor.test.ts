import { describe, expect, it } from "vitest";
import { TUTOR_HISTORY, buildTutorPrompt, userText } from "./tutor";

const base = { title: "海綿蛋糕", body: "用全蛋打發做的蛋糕", refs: [], source: "none" as const, history: [], question: "為什麼要隔水加熱？", ctx: null };

describe("書僮的提示詞", () => {
  it("筆記放在 system，最後一則是這次的問題", () => {
    const m = buildTutorPrompt(base);
    expect(m[0].role).toBe("system");
    expect(m[0].content).toContain("海綿蛋糕");
    expect(m[0].content).toContain("用全蛋打發做的蛋糕");
    expect(m[m.length - 1]).toEqual({ role: "user", content: "為什麼要隔水加熱？" });
  });
  it("反白的段落附在問題前面；沒有問題時請它解釋那段", () => {
    expect(userText("", "全蛋打發")).toContain("全蛋打發");
    expect(userText("", "全蛋打發").length).toBeGreaterThan("全蛋打發".length + 4);
    expect(userText("是什麼？", "全蛋")).toMatch(/全蛋[\s\S]*是什麼？$/);
  });
  it("相關筆記、個人知識庫的段落、最近幾輪對話都放進去", () => {
    const history = Array.from({ length: TUTOR_HISTORY + 4 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", content: `第${i}則`, quote: i === 13 ? null : undefined }));
    const m = buildTutorPrompt({ ...base, refs: [{ label: "N-02", title: "麵粉", body: "低筋" }], source: "linked", history, kb: "【K】\n" });
    expect(m[0].content).toContain("N-02｜麵粉｜低筋");
    expect(m.length).toBe(1 + TUTOR_HISTORY + 1);
    expect(m[1].content).toBe("第4則");
    expect(m[m.length - 1].content.startsWith("【K】")).toBe(true);
  });
  it("本機模型上下文小時，內文截短", () => {
    const m = buildTutorPrompt({ ...base, body: "字".repeat(10000), ctx: 4096 });
    expect(m[0].content.length).toBeLessThan(4000);
  });
});

import { describe, expect, it } from "vitest";
import { daysAgo, fmtTokens, kindOf, summarize, type UsageFile } from "./usage-stats";

const file: UsageFile = {
  days: {
    "2026-09-01": { qwen: { local: true, f: { chat: [1, 100, 10, 0] } } },
    "2026-09-30": { qwen: { local: true, f: { chat: [2, 300, 40, 1], doc: [1, 1000, 200, 0] } } },
    "2026-10-02": {
      qwen: { local: true, f: { qa: [1, 50, 5, 0] } },
      "gpt-x": { local: false, f: { chat: [1, 20, 30, 0] } },
    },
  },
};

describe("AI 用量統計", () => {
  it("全部：依模型、依功能加總，依 token 數排序", () => {
    const s = summarize(file, null, "2026-10-02");
    expect(s.total).toEqual({ calls: 6, prompt: 1470, completion: 285, est: 1 });
    expect(s.byModel.map((m) => [m.model, m.local, m.calls])).toEqual([
      ["qwen", true, 5],
      ["gpt-x", false, 1],
    ]);
    expect(s.byFeature.map((f) => [f.feature, f.prompt + f.completion])).toEqual([
      ["doc", 1200],
      ["chat", 500],
      ["qa", 55],
    ]);
    expect(s.byDay.map((d) => d.day)).toEqual(["2026-09-01", "2026-09-30", "2026-10-02"]);
  });

  it("有起始日：範圍外的不算，沒用到的日子補 0", () => {
    const s = summarize(file, "2026-09-30", "2026-10-02");
    expect(s.total.calls).toBe(5);
    expect(s.byDay.map((d) => [d.day, d.calls])).toEqual([
      ["2026-09-30", 3],
      ["2026-10-01", 0],
      ["2026-10-02", 2],
    ]);
  });

  it("依來源：舊紀錄只分本機／線上；同名模型不同來源分開；可以只看一個來源", () => {
    const f: UsageFile = {
      days: {
        "2026-10-03": {
          qwen: { local: true, src: "ollama", f: { chat: [1, 10, 10, 0] } },
          "qwen#online:api.x.com": { local: false, src: "online:api.x.com", model: "qwen", f: { chat: [2, 50, 50, 0] } },
          old: { local: false, f: { qa: [1, 5, 5, 0] } },
        },
      },
    };
    const all = summarize(f, null, "2026-10-03");
    expect(all.bySource.map((x) => [x.src, x.calls])).toEqual([
      ["online:api.x.com", 2],
      ["ollama", 1],
      ["online:?", 1],
    ]);
    expect(all.byModel.map((m) => [m.model, m.src])).toEqual([
      ["qwen", "online:api.x.com"],
      ["qwen", "ollama"],
      ["old", "online:?"],
    ]);
    const one = summarize(f, null, "2026-10-03", "ollama");
    expect(one.total.calls).toBe(1);
    expect(one.byFeature.map((x) => x.feature)).toEqual(["chat"]);
    // 篩選按鈕用的來源清單不受篩選影響
    expect(one.bySource.length).toBe(3);
    // 整類服務：線上服務包含舊紀錄的「線上」
    const online = summarize(f, null, "2026-10-03", "kind:online");
    expect(online.total.calls).toBe(3);
    expect(summarize(f, null, "2026-10-03", "kind:lmstudio").total.calls).toBe(0);
    expect([kindOf("ollama"), kindOf("local:localhost:1234"), kindOf("local:?"), kindOf("online:api.x.com")]).toEqual(["ollama", "lmstudio", "lmstudio", "online"]);
    // 依設定頁的哪一區：線上服務那一區的本機位址（Strata）算線上服務、別台電腦的 Ollama 算 Ollama
    expect([kindOf("online:127.0.0.1:8080"), kindOf("ollama:192.168.1.5:11434")]).toEqual(["online", "ollama"]);
  });

  it("日期與數字格式", () => {
    expect(daysAgo(0, new Date(2026, 9, 2))).toBe("2026-10-02");
    expect(daysAgo(6, new Date(2026, 9, 2))).toBe("2026-09-26");
    expect([fmtTokens(950), fmtTokens(1234), fmtTokens(12345), fmtTokens(2_500_000)]).toEqual(["950", "1.23K", "12.3K", "2.5M"]);
  });
});

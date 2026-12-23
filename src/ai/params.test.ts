import { describe, expect, it } from "vitest";
import { requestParams, sanitizeParams } from "./params";

describe("AI 參數", () => {
  const all = sanitizeParams({
    chat: {
      temperature: { on: true, v: 0.9 },
      top_k: { on: true, v: 40.4 },
      repeat_penalty: { on: false, v: 1.3 },
      think: { on: true, v: true },
      think_level: { on: true, v: "high" },
    },
  });

  it("只送開啟、而且服務支援的參數", () => {
    expect(requestParams("chat", "ollama", all)).toEqual({ temperature: 0.9, top_k: 40, think: true, think_level: "high" });
    // 線上服務：沒有 top_k、沒有思考開關，只有深度（reasoning_effort）
    expect(requestParams("chat", "online", all)).toEqual({ temperature: 0.9, think_level: "high" });
    // 沒設定的功能：什麼都不送
    expect(requestParams("doc", "ollama", all)).toEqual({});
  });

  it("本機服務沒開思考時不送深度；LM Studio 明確關閉思考", () => {
    const p = sanitizeParams({ qa: { think_level: { on: true, v: "low" } } });
    expect(requestParams("qa", "ollama", p)).toEqual({});
    expect(requestParams("qa", "lmstudio", p)).toEqual({ think: false });
    expect(requestParams("qa", "online", p)).toEqual({ think_level: "low" });
    // 沒指定功能：Ollama、線上什麼都不送，LM Studio 也關閉思考
    expect(requestParams(undefined, "ollama", p)).toEqual({});
    expect(requestParams(undefined, "lmstudio", p)).toEqual({ think: false });
    expect(requestParams(undefined, "online", p)).toEqual({});
  });

  it("LM Studio 開了思考才送深度", () => {
    const p = sanitizeParams({ qa: { think: { on: true, v: true }, think_level: { on: true, v: "high" } } });
    expect(requestParams("qa", "lmstudio", p)).toEqual({ think: true, think_level: "high" });
  });

  it("驗證：範圍外夾住、型別錯的丟掉、不認得的功能略過", () => {
    const p = sanitizeParams({
      body: { temperature: { on: true, v: 9 }, top_p: { on: true, v: "x" }, think_level: { on: true, v: "max" } },
      nope: { temperature: { on: true, v: 1 } },
    });
    expect(p).toEqual({ body: { temperature: { on: true, v: 2 } } });
    expect(sanitizeParams(null)).toEqual({});
  });
});

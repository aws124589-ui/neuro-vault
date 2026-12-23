import { describe, expect, it } from "vitest";
import { DEFAULT_AI, ONLINE_KEY, parallelLimit, sanitizeAi, toConfig } from "./config";

describe("sanitizeAi", () => {
  it("掃描版 PDF 的頁數只接受選項（0 是全部，預設）", () => {
    expect(sanitizeAi({}).scanPages).toBe(0);
    expect(sanitizeAi({ scanPages: 20 }).scanPages).toBe(20);
    expect(sanitizeAi({ scanPages: 7 }).scanPages).toBe(0);
  });

  it("不合法的欄位用預設值", () => {
    expect(sanitizeAi(null)).toEqual(DEFAULT_AI);
    const s = sanitizeAi({ active: "cloud", ollama: { url: "  ", model: 5, ctx: 1234 }, maxNodes: 99, autoSuggest: "yes" });
    expect(s).toEqual(DEFAULT_AI);
  });

  it("保留合法的設定", () => {
    const s = sanitizeAi({ active: "lmstudio", lmstudio: { url: "http://pc:1234/v1", model: "qwen", ctx: 16384 }, ollama: { ctx: 16384 }, autoSuggest: true, maxNodes: 12 });
    expect(s.active).toBe("lmstudio");
    expect(s.lmstudio).toEqual({ url: "http://pc:1234/v1", model: "qwen", ctx: 16384, parallel: false, parallelN: 2 });
    // LM Studio 的上下文是從 LM Studio 讀到的，任意長度都可以；不合法的用預設值
    expect(sanitizeAi({ lmstudio: { ctx: 12345 } }).lmstudio.ctx).toBe(12345);
    expect(sanitizeAi({ lmstudio: { ctx: -1 } }).lmstudio.ctx).toBe(8192);
    expect(sanitizeAi({ ollama: { ctx: 12345 } }).ollama.ctx).toBe(8192);
    expect(s.ollama.ctx).toBe(16384);
    expect(s.autoSuggest).toBe(true);
    expect(s.maxNodes).toBe(12);
  });

  it("線上服務的併發與流量限制：預設開啟 5 個、RPM 500、TPM 100 萬；併發不設上限，0 是不限制", () => {
    expect(DEFAULT_AI.online).toMatchObject({ parallel: true, parallelN: 5, rpm: 500, tpm: 1_000_000 });
    expect(sanitizeAi({ online: { parallel: false, parallelN: 8, rpm: 0, tpm: 0 } }).online).toMatchObject({ parallel: false, parallelN: 8, rpm: 0, tpm: 0 });
    expect(sanitizeAi({ online: { parallelN: 200 } }).online.parallelN).toBe(200);
    expect(sanitizeAi({ online: { parallelN: 0, rpm: -1, tpm: 2.5 } }).online).toMatchObject({ parallelN: 5, rpm: 500, tpm: 1_000_000 });
  });

  it("目前的服務開了併發才同時送出多個請求", () => {
    expect(parallelLimit({ ...DEFAULT_AI, active: "online" })).toBe(5);
    expect(parallelLimit({ ...DEFAULT_AI, active: "online", online: { ...DEFAULT_AI.online, parallel: false } })).toBe(1);
    // 本機服務預設關，開了才同時送
    expect(parallelLimit({ ...DEFAULT_AI, active: "ollama" })).toBe(1);
    expect(parallelLimit({ ...DEFAULT_AI, active: "lmstudio" })).toBe(1);
    const local = sanitizeAi({ active: "ollama", ollama: { parallel: true, parallelN: 3 } });
    expect(parallelLimit(local)).toBe(3);
    expect(sanitizeAi({}).ollama).toMatchObject({ parallel: false, parallelN: 2 });
  });
});

describe("toConfig", () => {
  const s = { ...DEFAULT_AI, ollama: { ...DEFAULT_AI.ollama, model: "q" }, online: { ...DEFAULT_AI.online, url: "https://x/v1", model: "g" } };
  it("Ollama 用原生 API 並帶上下文長度", () => {
    expect(toConfig(s, "ollama")).toEqual({ provider: "ollama", base_url: "http://localhost:11434", model: "q", ctx: 8192, key_name: null });
  });
  it("LM Studio 與線上服務走 OpenAI 相容 API；只有線上服務需要金鑰", () => {
    expect(toConfig(s, "lmstudio")).toMatchObject({ provider: "openai", key_name: null, ctx: 8192 });
    expect(toConfig(s, "online")).toMatchObject({ provider: "openai", base_url: "https://x/v1", key_name: ONLINE_KEY });
  });
});

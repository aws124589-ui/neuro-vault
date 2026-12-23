import { describe, expect, it } from "vitest";
import { DEFAULT_AI } from "./config";
import { DEFAULT_KB, contentLang, hasModel, kbToConfig, looksLikeEmbed, recommendedEmbed, sanitizeKb } from "./kb-config";

describe("個人知識庫的嵌入模型設定", () => {
  it("讀入時逐欄驗證", () => {
    expect(sanitizeKb(undefined)).toEqual(DEFAULT_KB);
    expect(sanitizeKb({ provider: "online", model: " bge-m3 " })).toEqual({ ...DEFAULT_KB, enabled: true, provider: "online", model: "bge-m3" });
    // 總開關：新安裝關閉；舊設定沒有這個欄位時，選過嵌入模型的視為開啟
    expect(DEFAULT_KB.enabled).toBe(false);
    expect(sanitizeKb({ model: "bge-m3", enabled: false }).enabled).toBe(false);
    expect(sanitizeKb({ model: "" }).enabled).toBe(false);
    expect(sanitizeKb({ provider: "nope", model: 3 })).toEqual(DEFAULT_KB);
    expect(sanitizeKb({ use: { qa: false, chat: "x" }, k: 8 })).toMatchObject({ use: { qa: false, chat: true, assist: true }, k: 8 });
    expect(sanitizeKb({ k: 0 }).k).toBe(5);
    expect(sanitizeKb({ k: 2.5 }).k).toBe(5);
    expect(sanitizeKb({ folder: " D:\\KB " }).folder).toBe("D:\\KB");
    expect(sanitizeKb({ exclude: [" drafts/ ", "", "drafts/", 3, "*.log"] }).exclude).toEqual(["drafts/", "*.log"]);
  });

  it("依語言推薦嵌入模型；模型清單比對忽略標籤", () => {
    expect(recommendedEmbed("zh-TW")).toBe("bge-m3");
    expect(recommendedEmbed("en")).toBe("nomic-embed-text");
    // 已經有內容時看內容的語言，不看介面語言
    expect(recommendedEmbed("en", ["機器學習筆記", "神經網路"])).toBe("bge-m3");
    expect(recommendedEmbed("zh-TW", ["Machine learning notes", "Neural networks"])).toBe("nomic-embed-text");
    expect(recommendedEmbed("zh-TW", ["React 的 useEffect 筆記"])).toBe("bge-m3");
    expect(contentLang([])).toBe("");
    expect(contentLang(["2024-01.pdf"])).toBe("en");
    expect(contentLang(["日本語のメモ"])).toBe("zh");
    expect(hasModel(["bge-m3:latest", "qwen3:8b"], "bge-m3")).toBe(true);
    expect(hasModel(["bge-m3-extra"], "bge-m3")).toBe(false);
  });

  it("服務的位址與金鑰沿用 AI 設定，模型換成嵌入模型", () => {
    expect(kbToConfig(DEFAULT_AI, { ...DEFAULT_KB, provider: "ollama", model: "nomic-embed-text" })).toEqual({
      provider: "ollama",
      base_url: "http://localhost:11434",
      model: "nomic-embed-text",
      ctx: null,
      key_name: null,
    });
    expect(kbToConfig(DEFAULT_AI, { ...DEFAULT_KB, provider: "online", model: "text-embedding-3-small" })).toMatchObject({ provider: "openai", key_name: "api-key:online" });
    // 線上服務另外設定（有些服務商只有 LLM）：用自己的位址與金鑰
    const own = { ...DEFAULT_KB, provider: "online" as const, model: "embed-x", online: { same: false, url: "https://embed.example.com/v1" } };
    expect(kbToConfig(DEFAULT_AI, own)).toEqual({ provider: "openai", base_url: "https://embed.example.com/v1", model: "embed-x", ctx: null, key_name: "api-key:kb-online" });
    // 本機服務不受影響
    expect(kbToConfig(DEFAULT_AI, { ...own, provider: "ollama" }).key_name).toBeNull();
    // 舊設定沒有 online：沿用 AI 模型的線上服務
    expect(sanitizeKb({}).online).toEqual({ same: true, url: DEFAULT_AI.online.url });
    expect(sanitizeKb({ online: { same: false, url: " " } }).online).toEqual({ same: false, url: DEFAULT_AI.online.url });
  });

  it("看起來像嵌入模型的名稱", () => {
    expect(["nomic-embed-text:latest", "bge-m3", "mxbai-embed-large", "text-embedding-3-small"].every(looksLikeEmbed)).toBe(true);
    expect(looksLikeEmbed("qwen3:8b")).toBe(false);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

const sent: string[] = [];
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string) => {
    sent.push(cmd);
    return cmd === "ai_key_exists" ? true : [];
  }),
  Channel: class {
    onmessage: unknown = null;
  },
}));

const { settings } = await import("../state/settings");
const client = await import("./client");

describe("關閉 AI", () => {
  beforeEach(() => {
    sent.length = 0;
    settings.set({ aiOff: false, ai: { ...settings.get().ai, active: "ollama", ollama: { ...settings.get().ai.ollama, model: "m" } }, kb: { ...settings.get().kb, model: "e" } });
  });

  it("開著時任何 AI 請求都不送給後端，aiReady／kbReady 都是 false", async () => {
    settings.set({ aiOff: true });
    expect(client.aiReady()).toBe(false);
    expect(client.kbReady()).toBe(false);
    await expect(client.chatStream([{ role: "user", content: "hi" }], () => {})).rejects.toThrow();
    await expect(client.chatJson([{ role: "user", content: "hi" }])).rejects.toThrow();
    await expect(client.listModels(client.activeConfig())).rejects.toThrow();
    await expect(client.kbQuery("x")).rejects.toThrow();
    await expect(client.embedTexts(["x"])).rejects.toThrow();
    expect(sent).toEqual([]);
  });

  it("金鑰管理、停止請求不受影響", async () => {
    settings.set({ aiOff: true });
    expect(await client.keys.exists("k")).toBe(true);
    await client.cancel("r");
    expect(sent).toEqual(["ai_key_exists", "ai_cancel"]);
  });

  it("沒關時照常送出", async () => {
    expect(client.aiReady()).toBe(true);
    await client.chatJson([{ role: "user", content: "hi" }]);
    expect(sent).toEqual(["ai_chat"]);
  });
});

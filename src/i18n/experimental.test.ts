import { afterEach, describe, expect, it } from "vitest";
import { setLang, t } from "./index";
import { EXPERIMENTAL } from "./experimental";

describe("實驗中的功能", () => {
  afterEach(() => setLang("zh-TW"));

  it("登記的文字自動加上（實驗），沒登記的不變", () => {
    expect(t("chat.attach.title")).toMatch(/（實驗）$/);
    expect(t("org.title")).not.toMatch(/實驗/);
    expect(t("act.chatImport")).toBe("對話搬家");
    expect(t("act.doc")).toBe("文件分析");
    setLang("en");
    expect(t("chat.attach.title")).toMatch(/ \(experimental\)$/);
    expect(t("act.chatImport")).toBe("Bring Your Chats");
    expect(t("act.assist")).toBe("AI assistant");
  });

  it("每個功能至少登記一段文字", () => {
    for (const [id, keys] of Object.entries(EXPERIMENTAL)) expect(keys.length, id).toBeGreaterThan(0);
  });
});

import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../../i18n";
import { EDITABLE, missingParams, sanitizePrompts } from "./editable";
import { defaultPrompt, pt, setPromptOverrides } from "./index";

afterEach(() => {
  setPromptOverrides({});
  setLang("zh-TW");
});

describe("可修改的提示詞", () => {
  it("清單裡的 key 都存在、不重複", () => {
    const keys = EDITABLE.flatMap((g) => g.items.map((i) => i.key));
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) expect(defaultPrompt(k, "zh-TW"), k).toBeTruthy();
  });

  it("找出少掉的參數", () => {
    expect(missingParams("suggest.system", "zh-TW", "隨便挑")).toEqual(["{max}"]);
    expect(missingParams("suggest.system", "zh-TW", "最多 {max} 個")).toEqual([]);
  });

  it("驗證：只留開放的 key、參數齊全、和預設不同", () => {
    const out = sanitizePrompts(
      {
        "zh-TW": {
          "body.system": "你是寫作助理。",
          "suggest.system": "沒有參數",
          "p.none": "不開放",
          "ask.system": defaultPrompt("ask.system", "zh-TW"),
          "qa.system": 3,
        },
        en: { "chat.system": "Be brief." },
        fr: { "body.system": "x" },
      },
      ["zh-TW", "en"],
    );
    expect(out).toEqual({ "zh-TW": { "body.system": "你是寫作助理。" }, en: { "chat.system": "Be brief." } });
    expect(sanitizePrompts("bad", ["zh-TW"])).toEqual({});
  });

  it("自訂的提示詞只在該語言生效", () => {
    setPromptOverrides({ en: { "body.system": "Custom EN" } });
    expect(pt("body.system")).toBe(defaultPrompt("body.system", "zh-TW"));
    setLang("en");
    expect(pt("body.system")).toBe("Custom EN");
  });
});

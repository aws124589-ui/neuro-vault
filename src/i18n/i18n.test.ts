import { describe, expect, it } from "vitest";
import { en } from "./en/index";
import { lang, setLang, t } from "./index";
import { zhTW } from "./zh-TW/index";

describe("多語言", () => {
  it("英文字典的 key 和中文完全一致，且沒有空字串", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zhTW).sort());
    for (const [k, v] of Object.entries(en)) expect(v.trim(), k).not.toBe("");
  });

  it("參數 {name} 在兩種語言都保留", () => {
    for (const k of Object.keys(zhTW) as (keyof typeof zhTW)[]) {
      const a = zhTW[k].match(/\{\w+\}/g)?.sort() ?? [];
      const b = en[k].match(/\{\w+\}/g)?.sort() ?? [];
      expect(b, k).toEqual(a);
    }
  });

  it("切換語言後 t() 回傳對應文字", () => {
    expect(lang()).toBe("zh-TW");
    expect(t("tb.search")).toBe("搜尋");
    setLang("en");
    expect(t("tb.search")).toBe("Search");
    setLang("zh-TW");
  });
});

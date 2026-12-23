import { describe, expect, it } from "vitest";
import { sanitize } from "./persist-settings";

describe("sanitize", () => {
  it("保留合法的欄位", () => {
    expect(sanitize({ light: true, fx: false, meta: true, panelOpen: false, sortKey: "az", sortDir: -1 })).toEqual({
      theme: "office", fx: false, meta: true, panelOpen: false, sortKey: "az", sortDir: -1,
    });
  });

  it("主題與自訂主題（有 theme 時不看舊的 light）", () => {
    const out = sanitize({ theme: "c-a", light: true, customThemes: [{ id: "c-a", base: "dark", colors: {} }, { id: "c-a" }, { id: "bad" }, 3] });
    expect(out.theme).toBe("c-a");
    expect(out.customThemes?.map((c) => c.id)).toEqual(["c-a"]);
  });

  it("忽略型別不對、不認得的欄位", () => {
    expect(sanitize({ light: "yes", fx: 1, sortKey: "size", sortDir: 2, autoLock: -5, unknown: true })).toEqual({});
    expect(sanitize({ autoLock: 15 })).toEqual({ autoLock: 15 });
  });

  it("不是物件時回傳空設定", () => {
    expect(sanitize(null)).toEqual({});
    expect(sanitize([1, 2])).toEqual({});
  });
});

describe("自訂按鈕設定", () => {
  it("數量限制在 0–16，功能 id 只留字串", () => {
    expect(sanitize({ quick: { count: 3, slots: ["overview", 5, "qa"] } }).quick).toEqual({ count: 3, slots: ["overview", "", "qa"] });
    expect(sanitize({ quick: { count: 16 } }).quick?.count).toBe(16);
    expect(sanitize({ quick: { count: 17, slots: "x" } }).quick).toEqual({ count: 2, slots: [] });
    expect(sanitize({ quick: { count: 0 } }).quick).toEqual({ count: 0, slots: [] });
    expect(sanitize({}).quick).toBeUndefined();
  });
});

describe("語言與座標", () => {
  it("只接受支援的語言", () => {
    expect(sanitize({ lang: "en", coords: false })).toEqual({ lang: "en", coords: false });
    expect(sanitize({ lang: "fr" }).lang).toBeUndefined();
  });
});

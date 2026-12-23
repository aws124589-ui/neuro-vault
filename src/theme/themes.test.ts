import { describe, expect, it } from "vitest";
import { isHex, mix } from "./color";
import { isReddish } from "./color";
import { BUILTIN, COLOR_KEYS, canvasPalette, cssVars, DEFAULT_THEME, resolveTheme, sanitizeCustom } from "./themes";

describe("color", () => {
  it("mix", () => {
    expect(mix("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(mix("#00e5ff", "#ffffff", 0)).toBe("#00e5ff");
  });
});

describe("偏紅判斷", () => {
  it("紅、粉紅偏紅；橘、棕、灰、青不算", () => {
    expect(isReddish("#ff0000")).toBe(true);
    expect(isReddish("#e8243c")).toBe(true);
    expect(isReddish("#ff3ea5")).toBe(true);
    expect(isReddish("#ff7eb6")).toBe(true);
    expect(isReddish("#ffb347")).toBe(false);
    expect(isReddish("#9a5b1e")).toBe(false);
    expect(isReddish("#808080")).toBe(false);
    expect(isReddish("#00e5ff")).toBe(false);
  });
});

describe("themes", () => {
  it("內建主題的 id 不重複、顏色都合法", () => {
    expect(new Set(BUILTIN.map((b) => b.id)).size).toBe(BUILTIN.length);
    for (const b of BUILTIN) for (const k of COLOR_KEYS) expect(isHex(b.colors[k]), `${b.id}.${k}`).toBe(true);
  });

  it("找不到的主題退回預設", () => {
    expect(resolveTheme("nope", []).id).toBe(DEFAULT_THEME);
    expect(resolveTheme("office", []).base).toBe("light");
  });

  it("自訂主題優先", () => {
    const c = sanitizeCustom({ id: "c-1", name: "我的", base: "light", colors: { accent: "#123456" } })!;
    expect(resolveTheme("c-1", [c]).colors.accent).toBe("#123456");
  });

  it("驗證自訂主題：壞的顏色用同底色的內建主題補上", () => {
    const c = sanitizeCustom({ id: "c-x", name: " ", base: "light", colors: { accent: "red", text: "#ABCDEF" } })!;
    expect(c.colors.accent).toBe(BUILTIN.find((b) => b.id === "office")!.colors.accent);
    expect(c.colors.text).toBe("#abcdef");
    expect(c.name).toBe("Custom");
    expect(sanitizeCustom({ id: "x", base: "dark" })).toBeNull();
    expect(sanitizeCustom(null)).toBeNull();
  });

  it("霓虹主題的 CSS 變數和舊版寫死的顏色一致", () => {
    const v = cssVars(resolveTheme("neon", []));
    expect(v["--cy"]).toBe("#00e5ff");
    expect(v["--cy-rgb"]).toBe("0, 229, 255");
    expect(v["--mint-rgb"]).toBe("110, 255, 199");
  });

  it("淺色主題沒有中央微光", () => {
    expect(canvasPalette(resolveTheme("office", [])).ambient).toBeNull();
    expect(canvasPalette(resolveTheme("neon", [])).ambient).not.toBeNull();
  });

  it("多選標記：一律紅色，主色偏紅時改用綠色", () => {
    const red = (id: string) => canvasPalette(resolveTheme(id, [])).pick;
    expect(red("neon")).toBe("#ff3344");
    expect(red("office")).toBe("#d92030");
    for (const th of BUILTIN) {
      const pal = canvasPalette(th);
      expect(pal.pick === "#ff3344" || pal.pick === "#d92030" || pal.pick === "#2bff88" || pal.pick === "#0f9d58").toBe(true);
    }
    const custom = { ...BUILTIN[0], id: "c-red", colors: { ...BUILTIN[0].colors, accent: "#e8243c" } };
    expect(canvasPalette(custom).pick).toBe("#2bff88");
  });
});

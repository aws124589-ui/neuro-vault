import { describe, expect, it } from "vitest";
import { locLabel, parseDocInput, parseTime } from "./locator";

describe("parseTime", () => {
  it.each([
    ["90", 90],
    ["90s", 90],
    ["1m30s", 90],
    ["1h2m3s", 3723],
    ["1:30", 90],
    ["1:02:03", 3723],
  ])("%s → %d 秒", (s, n) => expect(parseTime(s)).toBe(n));
  it("無法解析時回傳 null", () => expect(parseTime("abc")).toBeNull());
});

describe("parseDocInput", () => {
  it("名稱|路徑，Windows 路徑統一成反斜線，取出頁碼", () => {
    const d = parseDocInput('報告|"C:/資料/報告.pdf#page=3"')!;
    expect(d).toMatchObject({ label: "報告", kind: "file", uri: "C:\\資料\\報告.pdf", title: "報告.pdf", loc_kind: "page", loc_start: 3 });
  });

  it("同一份檔案不同頁，uri 相同（可以共用來源）", () => {
    expect(parseDocInput("C:\\a.pdf#page=3")!.uri).toBe(parseDocInput("C:\\a.pdf#page=12")!.uri);
  });

  it("YouTube 的 &t= 轉成時間並從網址移除", () => {
    const d = parseDocInput("https://www.youtube.com/watch?v=abc&t=1m30s")!;
    expect(d).toMatchObject({ kind: "url", uri: "https://www.youtube.com/watch?v=abc", loc_kind: "time", loc_start: 90 });
    expect(parseDocInput("https://youtu.be/abc?t=90")!.uri).toBe("https://youtu.be/abc");
  });

  it("其他網站的 t 參數不動", () => {
    const d = parseDocInput("https://example.com/page?t=5")!;
    expect(d.uri).toBe("https://example.com/page?t=5");
    expect(d.loc_kind).toBe("none");
  });

  it("媒體片段 #t=start,end", () => {
    expect(parseDocInput("https://example.com/v.mp4#t=10,20")).toMatchObject({ uri: "https://example.com/v.mp4", loc_kind: "time", loc_start: 10, loc_end: 20 });
  });

  it("其他 # 片段保留在網址裡", () => {
    expect(parseDocInput("https://app.example.com/#/notes")).toMatchObject({ uri: "https://app.example.com/#/notes", loc_kind: "none" });
  });

  it("沒有 scheme 的網址補上 https://；網址的預設名稱是網域加最後一段", () => {
    expect(parseDocInput("zh.wikipedia.org/wiki/知識圖譜")).toMatchObject({ kind: "url", uri: "https://zh.wikipedia.org/wiki/知識圖譜", title: "zh.wikipedia.org / 知識圖譜" });
  });

  it("單一字母加冒號視為磁碟代號，不是網址", () => {
    expect(parseDocInput("C:報告.pdf")).toMatchObject({ kind: "file", uri: "C:報告.pdf" });
    expect(parseDocInput("\\\\server\\share\\a.docx")).toMatchObject({ kind: "file", title: "a.docx" });
  });

  it("空白輸入回傳 null", () => expect(parseDocInput("  ")).toBeNull());
});

describe("locLabel", () => {
  it("各種位置的顯示文字", () => {
    const base = { loc_start: null, loc_end: null, loc_anchor: null };
    expect(locLabel({ ...base, loc_kind: "page", loc_start: 3, loc_end: 7 })).toBe("p.3–7");
    expect(locLabel({ ...base, loc_kind: "slide", loc_start: 2 })).toBe("投影片 2");
    expect(locLabel({ ...base, loc_kind: "time", loc_start: 3723 })).toBe("1:02:03");
    expect(locLabel({ ...base, loc_kind: "anchor", loc_anchor: "install" })).toBe("#install");
    expect(locLabel({ ...base, loc_kind: "none" })).toBe("");
  });
});

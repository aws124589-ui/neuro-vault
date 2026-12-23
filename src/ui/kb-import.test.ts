import { describe, expect, it } from "vitest";
import { docText } from "./kb-import";

describe("匯入個人知識庫的文字", () => {
  it("PDF 每頁、投影片每張前面加上頁碼標記，空白頁略過", () => {
    const text = docText({
      kind: "text",
      units: [
        { loc_kind: "page", n: 1, text: " 第一頁 " },
        { loc_kind: "page", n: 2, text: "  " },
        { loc_kind: "page", n: 3, text: "第三頁" },
      ],
      pageCount: 3,
      mime: "application/pdf",
      scanned: false,
    });
    expect(text).toBe("〔p.1〕\n第一頁\n\n〔p.3〕\n第三頁");
    expect(docText({ kind: "text", units: [{ loc_kind: "slide", n: 2, text: "標題" }], pageCount: 1, mime: "", scanned: false })).toBe("〔投影片 2〕\n標題");
  });

  it("一般文字原樣；掃描版 PDF 與圖片沒有文字", () => {
    expect(docText({ kind: "text", units: [{ loc_kind: "none", n: null, text: "筆記\n內容" }], pageCount: null, mime: "text/plain", scanned: false })).toBe("筆記\n內容");
    expect(docText({ kind: "text", units: [{ loc_kind: "page", n: 1, text: "x" }], pageCount: 1, mime: "", scanned: true })).toBe("");
    expect(docText({ kind: "images", images: [], pageCount: null, mime: "image/png" })).toBe("");
  });
});

describe("同步資料夾的路徑", () => {
  it("不分大小寫、斜線方向；資料夾名稱只是開頭相同不算", async () => {
    const { inFolder } = await import("./kb-import");
    expect(inFolder("C:\\KB\\sub\\a.md", "c:/kb/")).toBe(true);
    expect(inFolder("C:\\KB2\\a.md", "C:\\KB")).toBe(false);
    expect(inFolder("C:\\KB\\a.md", "")).toBe(false);
  });
});

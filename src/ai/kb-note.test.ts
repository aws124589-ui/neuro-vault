import { describe, expect, it } from "vitest";
import { noteFromJson, noteText, noteTextFor } from "./kb-note";

describe("節點寫成檔案", () => {
  it("知識庫的內文和 Rust 的 note_file 一致", () => {
    expect(noteText("md", "蛋糕", "烤 160 度")).toBe("# 蛋糕\n\n烤 160 度");
    expect(noteText("txt", "蛋糕", "")).toBe("蛋糕");
    expect(noteTextFor("C:\\KB\\nodes\\蛋糕 (N-01).json", "蛋糕", "烤")).toBe("蛋糕\n\n烤");
  });

  it("本程式的 JSON 筆記檔只取標題與內文，其他 JSON 原樣", () => {
    expect(noteFromJson(JSON.stringify({ format: "neurovault-note", version: 1, title: "蛋糕", body: "烤", label: "N-01" }))).toBe("蛋糕\n\n烤");
    expect(noteFromJson('{"a":1}')).toBeNull();
    expect(noteFromJson("not json")).toBeNull();
  });
});

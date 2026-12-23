import { describe, expect, it } from "vitest";
import { highlightCode } from "./code-hl";

describe("程式碼語法高亮", () => {
  it("標了語言時上色（class 用 hl- 開頭），文字照樣跳脫", () => {
    const html = highlightCode('def f(x):\n    return "<b>"  # 註解', "python");
    expect(html).toContain('<span class="hl-keyword">def</span>');
    expect(html).toContain('<span class="hl-comment"># 註解</span>');
    expect(html).toContain("&lt;b&gt;");
    expect(html).not.toContain("<b>");
  });

  it("語言別名也認得（py、js、ps1）", () => {
    expect(highlightCode("import os", "py")).toContain("hl-keyword");
    expect(highlightCode("const a = 1;", "js")).toContain("hl-keyword");
    expect(highlightCode("Get-ChildItem", "ps1")).toContain("hl-");
  });

  it("認不得的語言照原樣（只跳脫）", () => {
    expect(highlightCode("a < b", "brainfuck-x")).toBe("a &lt; b");
  });

  it("沒標語言時自動判斷", () => {
    expect(highlightCode('function hello() {\n  console.log("hi");\n  return 1;\n}', "")).toContain("hl-");
  });
});

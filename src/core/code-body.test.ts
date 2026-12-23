import { describe, expect, it } from "vitest";
import { codeBlocks, codeBody, codeKey, codeStats, parseCode, suggestCodeTitle } from "./code-body";

describe("程式碼節點的內文", () => {
  it("第一行 ```語言 標示語言", () => {
    expect(parseCode("```Python\nprint(1)\nprint(2)\n```")).toEqual({ lang: "python", code: "print(1)\nprint(2)" });
  });

  it("沒有標示時整段都是程式碼", () => {
    expect(parseCode("SELECT 1;")).toEqual({ lang: "", code: "SELECT 1;" });
    expect(parseCode("```\nx = 1\n```")).toEqual({ lang: "", code: "x = 1" });
  });

  it("組回內文後可以再解析回來", () => {
    const b = codeBody("TS", "const a = 1;\n\n");
    expect(b).toBe("```ts\nconst a = 1;\n```");
    expect(parseCode(b)).toEqual({ lang: "ts", code: "const a = 1;" });
  });
});

describe("回答裡的程式碼區塊與預設標題", () => {
  const reply = "含水量是 (甜度-糖量)/甜度 [N-01]。\n以下是計算含水量的 Python 函式：\n```python\ndef margin(rev, cost):\n    return (rev - cost) / rev\n```\n用法：\n```\nmargin(120, 74)\n```";

  it("切出每個區塊與它前面的說明", () => {
    const b = codeBlocks(reply);
    expect(b.map((x) => x.lang)).toEqual(["python", ""]);
    expect(b[0].code).toBe("def margin(rev, cost):\n    return (rev - cost) / rev");
    expect(b[1].before.trim()).toBe("用法：");
  });

  it("標題優先用說明，其次函式名稱、註解", () => {
    const b = codeBlocks(reply);
    expect(suggestCodeTitle(b[0].before, b[0].code)).toBe("計算含水量的 Python 函式");
    expect(suggestCodeTitle("", "def margin(): pass")).toBe("margin");
    expect(suggestCodeTitle("", "# 清理資料\nx = 1")).toBe("清理資料");
    expect(suggestCodeTitle("", "x = 1")).toBe("");
  });
});

describe("說明太籠統時用函式名稱", () => {
  it("「完整的 Python 函式，你可以直接複製使用」→ 函式名稱", () => {
    expect(suggestCodeTitle("以下是完整的 Python 函式，你可以直接複製使用：", "def calculate_gross_margin(r, c): ...")).toBe("calculate_gross_margin");
    expect(suggestCodeTitle("以下是完整的 Python 函式：", "x = 1")).toBe("完整的 Python 函式");
    expect(suggestCodeTitle("讀取 CSV 並計算平均，結果如下：", "def f(): ...")).toBe("讀取 CSV 並計算平均");
  });
});

describe("程式碼比對（對話裡已建立成程式碼節點的區塊）", () => {
  it("存成節點再讀回來，和回答裡的區塊對得上", () => {
    const code = "print(1)\nprint(2)\n";
    expect(codeKey(parseCode(codeBody("Python", code)).code)).toBe(codeKey(code));
  });
  it("結尾空白與 \r\n 不影響，內容不同就對不上", () => {
    expect(codeKey("a\r\nb  \n\n")).toBe(codeKey("a\nb"));
    expect(codeKey("a\nb")).not.toBe(codeKey("a\nc"));
  });

  it("行數與字元數：不算 ``` 那兩行、結尾空行與換行；中文一字算 1", () => {
    expect(codeStats(parseCode('```python\nprint(1)\nx = "質數"\n\n```').code)).toEqual({ lines: 2, chars: 16 });
    expect(codeStats("a\r\nb\n")).toEqual({ lines: 2, chars: 2 });
    expect(codeStats("")).toEqual({ lines: 0, chars: 0 });
  });
});

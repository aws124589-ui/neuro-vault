// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { mdHtml } from "./markdown";

const chip = { re: /\[([NCD])-(\d+)\]/g, html: (m: RegExpMatchArray) => (m[2] === "99" ? null : `<a class="nref" data-id="x${m[2]}">${m[1]}-${m[2]}</a>`) };

describe("AI 回答的 Markdown", () => {
  it("粗體、條列、行內程式碼、程式碼區塊、標題、表格", () => {
    const h = mdHtml("**重點**\n\n- 甲\n- 乙\n\n1. 一\n2. 二\n\n用 `ls`\n\n```js\nlet a = 1;\n```\n\n## 小標\n\n| a | b |\n|---|---|\n| 1 | 2 |");
    expect(h).toContain("<strong>重點</strong>");
    expect(h).toMatch(/<ul>\s*<li>甲<\/li>/);
    expect(h).toContain("<ol>");
    expect(h).toContain("<code>ls</code>");
    expect(h).toContain('<pre><code class="language-js">let a = 1;');
    expect(h).toContain("<h2>小標</h2>");
    expect(h).toContain("<td>1</td>");
  });

  it("單一換行也換行", () => {
    expect(mdHtml("第一行\n第二行")).toContain("第一行<br>");
  });

  it("原始 HTML 不會變成標籤", () => {
    const h = mdHtml('<script>alert(1)</script><img src=x onerror="alert(1)"><b onclick="x()">b</b>');
    const d = document.createElement("div");
    d.innerHTML = h;
    expect(d.querySelector("script, img, b")).toBeNull();
    expect([...d.querySelectorAll("*")].some((e) => [...e.attributes].some((a) => a.name.startsWith("on")))).toBe(false);
    expect(h).toContain("&lt;script&gt;");
  });

  it("圖片不顯示、不會去抓外部網址", () => {
    const h = mdHtml("![追蹤](https://evil.example/t.png)");
    expect(h).not.toContain("<img");
    expect(h).toContain('<span class="md-link" title="https://evil.example/t.png">🖼 追蹤</span>');
    expect(h).not.toContain("!");
  });

  it("連結只顯示文字，網址在滑鼠提示裡，javascript: 也不能點", () => {
    const h = mdHtml("[官網](https://example.com) 與 [壞](javascript:alert(1))");
    expect(h).not.toContain("<a");
    expect(h).not.toContain("href");
    expect(h).toContain('<span class="md-link" title="https://example.com">官網</span>');
  });

  it("網址不會自動變成連結", () => {
    expect(mdHtml("看 https://example.com")).not.toContain("<a");
  });

  it("節點標籤換成程式產生的 HTML，認不得的原樣顯示", () => {
    const h = mdHtml("見 [N-05] 與 **[C-01]**，還有 [N-99]", chip);
    expect(h).toContain('<a class="nref" data-id="x05">N-05</a>');
    expect(h).toContain('<strong><a class="nref" data-id="x01">C-01</a></strong>');
    expect(h).toContain("[N-99]");
  });

  it("佔位字元跑進網址時拿掉，程式產生的 HTML 不會進到屬性裡", () => {
    const h = mdHtml("[看](https://a.example/[N-05])", chip);
    expect(h).not.toContain("nref");
    expect(h).not.toMatch(/[]/);
  });

  it("回答裡自己帶的佔位字元會被拿掉", () => {
    const h = mdHtml("偽造 0 [N-05]", chip);
    expect(h.match(/nref/g)?.length).toBe(1);
  });
});

describe("筆記內文的螢光筆 ==文字==", () => {
  const hl = (s: string) => mdHtml(s, undefined, { highlight: true });
  it("標成 <mark>，裡面的粗體照樣排版", () => {
    expect(hl("這是 ==重點== 喔")).toContain("<mark>重點</mark>");
    expect(hl("==**粗**的==")).toContain("<mark><strong>粗</strong>的</mark>");
  });
  it("比較式、=== 、前後有空白的不算", () => {
    for (const s of ["a == b == c", "x === y", "== 空白 ==", "==沒有結尾"]) expect(hl(s)).not.toContain("<mark>");
  });
  it("AI 回答不認得螢光筆", () => {
    expect(mdHtml("==重點==")).not.toContain("<mark>");
  });
});

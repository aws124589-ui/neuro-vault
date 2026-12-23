// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { htmlText, parsePastedHtml } from "./paste-html";

describe("貼上的 HTML", () => {
  it("ChatGPT：依 data-message-author-role 分問答，略過螢幕閱讀器的隱藏標記與按鈕", () => {
    const html =
      '<p>這是已分享的 ChatGPT 對話副本</p>' +
      '<article><h5 class="sr-only">你說：</h5><div data-message-author-role="user"><div class="whitespace-pre-wrap">投石問路\n🪨：我是什麼？</div></div></article>' +
      '<article><h6 class="sr-only">ChatGPT 說：</h6><div data-message-author-role="assistant"><div class="markdown"><p>不是，你只是被成語安排了。</p>\n<ul>\n<li>一</li>\n<li>\n<p><span role="button"><span aria-hidden="true"><svg></svg></span>二</span></p>\n</li>\n</ul>' +
      '<pre><div>python<button>複做法式碼</button></div><code class="language-python">print(1)\n</code></pre></div></div></article>' +
      '<div data-message-author-role="tool">略過</div>';
    const r = parsePastedHtml(html, { url: "https://chatgpt.com/share/x" })!;
    expect(r.source).toBe("ChatGPT");
    expect(r.chat.origin_url).toBe("https://chatgpt.com/share/x");
    expect(r.chat.title).toBe("投石問路");
    expect(r.chat.messages).toEqual([
      { role: "user", content: "投石問路\n🪨：我是什麼？" },
      { role: "assistant", content: "不是，你只是被成語安排了。\n\n- 一\n- 二\n\n```python\nprint(1)\n```" },
    ]);
  });

  it("DeepSeek：思考過程不搬，只取正式回答", () => {
    const html =
      '<div class="a9bc"><span>该对话来自分享</span></div>' +
      '<div><div class="d29f ds-message"><div class="ds-collapsible-text"><span>投石問路</span></div></div><div role="button">編輯</div></div>' +
      '<div><div class="ds-message"><div class="x"><span>已思考（用时 7 秒）</span><div class="ds-think-content"><p>我们需要回答用户</p></div></div>' +
      '<div class="ds-markdown ds-assistant-message-main-content"><p>不是賤</p><p>是先遣炮灰<br>下次投 GPS</p></div><div class="d">本回答由 AI 生成</div></div></div>';
    const r = parsePastedHtml(html)!;
    expect(r.source).toBe("DeepSeek");
    expect(r.chat.messages).toEqual([
      { role: "user", content: "投石問路" },
      { role: "assistant", content: "不是賤\n\n是先遣炮灰\n下次投 GPS" },
    ]);
  });

  it("Gemini：user-query／response-container，去掉「你說了」", () => {
    const html =
      '<h1>投石問路的心聲</h1>' +
      '<user-query><span class="user-query-container"><span class="cdk-visually-hidden">你說了</span><p>投石問路</p></span></user-query>' +
      '<response-container><div><mat-icon>thumb_up</mat-icon><message-content><p>石頭，別這樣想！</p></message-content></div></response-container>' +
      '<user-query><span>你說了\n</span><p>再一次</p></user-query>' +
      '<response-container><p>好</p></response-container>';
    const r = parsePastedHtml(html)!;
    expect(r.source).toBe("Gemini");
    expect(r.chat.messages.map((m) => [m.role, m.content])).toEqual([
      ["user", "投石問路"],
      ["assistant", "石頭，別這樣想！"],
      ["user", "再一次"],
      ["assistant", "好"],
    ]);
  });

  it("Claude：user-message／font-claude-response", () => {
    const html =
      '<div data-testid="user-message"><p>你好</p></div>' +
      '<div class="font-claude-response"><div class="font-claude-response"><p>嗨</p></div></div>';
    const r = parsePastedHtml(html)!;
    expect(r.source).toBe("Claude");
    expect(r.chat.messages).toEqual([
      { role: "user", content: "你好" },
      { role: "assistant", content: "嗨" },
    ]);
  });

  it("認不出結構時回傳 null（改用文字標記）", () => {
    expect(parsePastedHtml("<p>User: 你好</p><p>Assistant: 嗨</p>")).toBeNull();
    expect(parsePastedHtml("")).toBeNull();
  });

  it("htmlText：圖片留記號、表格用 tab", () => {
    const d = new DOMParser().parseFromString("<div><p>看<img src=x>圖</p><table><tr><td>a</td><td>b</td></tr></table></div>", "text/html");
    expect(htmlText(d.body)).toBe("看〔圖片〕圖\n\na\tb");
  });
});

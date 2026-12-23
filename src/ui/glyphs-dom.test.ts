// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { startGlyphs } from "./glyphs";

const tick = () => new Promise((r) => setTimeout(r, 20));

describe("畫面上的轉換", () => {
  it("新加上與改過的文字都會換成圖示，而且會停下來", async () => {
    const root = document.createElement("div");
    root.innerHTML = `<p>📌 固定</p><textarea>📌</textarea><div class="md" data-raw>📚 筆記</div>`;
    document.body.append(root);
    startGlyphs(root);
    expect(root.querySelector("p")!.innerHTML).toMatch(/^<svg class="gi"[^]*<\/svg> 固定$/);
    expect(root.querySelector("textarea")!.value).toBe("📌");
    expect(root.querySelector(".md")!.textContent).toBe("📚 筆記");
    const b = document.createElement("button");
    root.append(b);
    b.textContent = "⚡ 激活";
    await tick();
    expect(b.querySelectorAll("svg.gi-vi").length).toBe(1);
    b.textContent = "⚠ 再改一次";
    await tick();
    expect(b.querySelectorAll("svg.gi-am").length).toBe(1);
    expect(b.textContent).toBe(" 再改一次");
  });

  it("同一段文字裡第一個 emoji 也會換到（不受 lastIndex 影響）", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    startGlyphs(root);
    root.textContent = "📌 一 📌 二";
    await tick();
    expect(root.querySelectorAll("svg").length).toBe(2);
  });
});

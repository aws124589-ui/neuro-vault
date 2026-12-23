import { describe, expect, it } from "vitest";
import type { Node } from "../data/types";
import { buildPrompt, candidatesFor, parseSuggestions } from "./suggest";

const node = (id: string, seq: number, title: string, body = ""): Node => ({
  id, tab_id: "t", seq, type: "note", title, body, color: null, x: 0, y: 0, pinned: false,
  created_by: "human", ai_model: null, confidence: null, created_at: 0, updated_at: 0,
});

const target = node("t1", 1, "深度學習", "多層神經網絡");
const all = [target, node("a", 2, "反向傳播"), node("b", 3, "咖啡"), node("c", 12, "GPU"), node("d", 4, "")];

describe("candidatesFor", () => {
  it("排除自己、已連結、沒有標題的", () => {
    expect(candidatesFor(target, all, new Set(["b"])).map((n) => n.id)).toEqual(["a", "c"]);
  });
});

describe("buildPrompt", () => {
  it("用短編號列出候選", () => {
    const m = buildPrompt(target, candidatesFor(target, all, new Set()));
    expect(m[1].content).toContain("N-02｜反向傳播");
    expect(m[1].content).toContain("N-12｜GPU");
    expect(m[1].content).not.toContain("t1");
  });
});

describe("parseSuggestions", () => {
  const cands = candidatesFor(target, all, new Set());
  it("對應回節點 id，限制信心程度範圍", () => {
    const r = parseSuggestions({ links: [{ id: "N-02", reason: "訓練方法", confidence: 0.9 }, { id: "n-12", reason: "運算硬體", confidence: 3 }] }, cands);
    expect(r).toEqual([
      { id: "a", reason: "訓練方法", confidence: 0.9 },
      { id: "c", reason: "運算硬體", confidence: 1 },
    ]);
  });

  it("容許 N-5、5 這類寫法；略過不存在或重複的編號；最多 3 個", () => {
    const r = parseSuggestions({ links: [{ id: "2" }, { id: "N-2" }, { id: "N-99" }, { id: "N-3" }, { id: "12" }, { id: "N-4" }] }, cands);
    expect(r.map((s) => s.id)).toEqual(["a", "b", "c"]);
    expect(r[0].confidence).toBeNull();
  });

  it("回覆格式不對時回傳空陣列", () => {
    expect(parseSuggestions("亂碼", cands)).toEqual([]);
    expect(parseSuggestions(null, cands)).toEqual([]);
  });
});

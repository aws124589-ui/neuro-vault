import { describe, expect, it } from "vitest";
import { isGrok, parseGrok } from "./grok";

const t = (ms: number) => ({ $date: { $numberLong: String(ms) } });
const r = (id: string, sender: string, message: string, ms: number, parent?: string, extra: Record<string, unknown> = {}) => ({
  response: { _id: id, conversation_id: "C", message, sender, create_time: t(ms), ...(parent ? { parent_response_id: parent } : {}), model: "", ...extra },
});

describe("Grok 匯出檔", () => {
  it("依時間排、sender 大小寫與 grok-4 都當成 AI、附件留下記號", () => {
    const item = {
      conversation: { id: "C", title: "測試", create_time: "2026-10-02T09:31:27.992226Z", modify_time: "2026-10-02T09:31:44.708750Z" },
      responses: [r("b", "ASSISTANT", "回答一", 2000, "a"), r("a", "human", "問題一", 1000, "ghost", { file_attachments: ["x", "y"] }), r("c", "human", "問題二", 3000), r("d", "grok-4", "回答二", 4000, "c")],
    };
    expect(isGrok([item])).toBe(true);
    expect(isGrok([{ chat_messages: [] }])).toBe(false);
    const [c] = parseGrok([item]);
    expect(c).toMatchObject({ title: "測試", origin: "grok", origin_id: "C", created_at: Date.parse("2026-10-02T09:31:27.992Z") });
    expect(c.messages.map((m) => [m.role, m.content])).toEqual([
      ["user", "問題一\n〔附件 ×2〕"],
      ["assistant", "回答一"],
      ["user", "問題二"],
      ["assistant", "回答二"],
    ]);
    expect(c.messages[0].created_at).toBe(1000);
    expect(c.messages[3].ai_model).toBe("grok-4");
  });

  it("重新回答的分支：只搬最後那一路", () => {
    const item = {
      conversation: { id: "C", title: "", create_time: "2026-10-02T00:00:00Z" },
      responses: [r("q", "human", "問題", 1000, "root"), r("a1", "assistant", "舊回答", 2000, "q"), r("a2", "assistant", "新回答", 5000, "q"), r("q2", "human", "追問", 6000, "a2"), r("a3", "assistant", "追問的回答", 7000, "q2")],
    };
    const [c] = parseGrok([item]);
    expect(c.messages.map((m) => m.content)).toEqual(["問題", "新回答", "追問", "追問的回答"]);
    expect(c.title).toBe("問題");
    // 有 leaf_response_id 時照它走
    const [d] = parseGrok([{ ...item, conversation: { ...item.conversation, leaf_response_id: "a1" } }]);
    expect(d.messages.map((m) => m.content)).toEqual(["問題", "舊回答"]);
  });
});

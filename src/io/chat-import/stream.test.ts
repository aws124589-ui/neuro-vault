// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { parseGemini } from "./gemini";
import { buildIndex, type ExportReader, loadChats } from "./stream";

const gpt = (i: number) => ({
  title: `對話 ${i}`,
  conversation_id: `c-${i}`,
  create_time: 1759000000 + i,
  update_time: 1759000000 + i,
  current_node: "a",
  mapping: {
    r: { id: "r", parent: null, children: ["u"], message: null },
    u: { id: "u", parent: "r", children: ["a"], message: { author: { role: "user" }, content: { content_type: "text", parts: [`問題 ${i}`] }, recipient: "all" } },
    a: { id: "a", parent: "u", children: [], message: { author: { role: "assistant" }, content: { content_type: "text", parts: [`回答 ${i}`] }, metadata: { model_slug: "gpt-4o" }, recipient: "all" } },
  },
});

function reader(items: unknown[]): ExportReader & { calls: [number, number][] } {
  const calls: [number, number][] = [];
  return { count: items.length, calls, items: async (s, n) => (calls.push([s, n]), items.slice(s, s + n)) };
}

describe("大檔的對話清單", () => {
  it("一批一批做出清單，不留內容；搬家時重新讀連續的元素", async () => {
    const items = Array.from({ length: 450 }, (_, i) => gpt(i));
    items[3] = { mapping: {} } as never; // 解析不出來的元素略過
    const r = reader(items);
    const seen: number[] = [];
    const { source, entries } = await buildIndex(r, (d) => seen.push(d));
    expect(source.id).toBe("chatgpt");
    expect(entries.length).toBe(449);
    expect(seen).toEqual([200, 400, 450]);
    expect(entries[0]).toMatchObject({ title: "對話 0", first: "問題 0", count: 2, model: "gpt-4o", origin_id: "c-0", elem: 0, chat: null });
    expect(entries[3].elem).toBe(4);

    r.calls.length = 0;
    const got: string[] = [];
    const picked = [entries[10], entries[11], entries[12], entries[300]];
    await loadChats(r, picked, source, async (cs) => void got.push(...cs.map((c) => c.title)), 3);
    expect(got).toEqual(["對話 11", "對話 12", "對話 13", "對話 301"]);
    expect(r.calls).toEqual([
      [11, 3],
      [301, 1],
    ]);
  });

  it("認不出來源、空檔案時丟出錯誤", async () => {
    await expect(buildIndex(reader([{ a: 1 }]), () => {})).rejects.toThrow();
    await expect(buildIndex(reader([]), () => {})).rejects.toThrow();
  });

  it("Gemini：整份解析，相隔 30 分鐘內合成一段對話", async () => {
    const rec = (min: number, q: string, a: string) => ({
      header: "Gemini Apps",
      title: `Prompted ${q}`,
      time: new Date(Date.UTC(2026, 8, 1, 10, min)).toISOString(),
      products: ["Gemini Apps"],
      safeHtmlItem: [{ html: `<p>${a}</p>` }],
    });
    // My Activity 是新的在前
    const items = [rec(200, "第三題", "答三"), { header: "Gemini Apps", title: "Gave feedback", time: "2026-09-01T10:05:00Z" }, rec(20, "第二題", "答二"), rec(0, "第一題", "<b>答</b>一")];
    const { source, entries } = await buildIndex(reader(items), () => {});
    expect(source.id).toBe("gemini");
    expect(entries.map((e) => [e.title, e.count, e.elem, !!e.chat])).toEqual([
      ["第一題", 4, null, true],
      ["第三題", 2, null, true],
    ]);
    expect(entries[0].chat!.messages.map((m) => m.content)).toEqual(["第一題", "答一", "第二題", "答二"]);
    expect(entries[0].origin_id).toBe("gemini:2026-09-01T10:00:00.000Z");
    expect(parseGemini([{ header: "YouTube", title: "Watched x", time: "2026-09-01T10:00:00Z" }])).toEqual([]);
  });
});

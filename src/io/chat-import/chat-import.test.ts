import { describe, expect, it } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { isChatExportName, parsePasted, readExport, SOURCES } from "./index";
import { parseChatGpt } from "./chatgpt";
import { parseClaude } from "./claude";

const node = (id: string, parent: string | null, children: string[], message: unknown) => ({ id, parent, children, message });
const msg = (role: string, parts: unknown[], extra: Record<string, unknown> = {}) => ({
  author: { role },
  content: { content_type: "text", parts },
  create_time: 1759000000,
  metadata: {},
  recipient: "all",
  ...extra,
});

/** ChatGPT：一棵樹，使用者編輯過問題（有兩個分支），畫面上是第二個分支 */
const gpt = [
  {
    title: "睡眠癱瘓",
    create_time: 1759000000.5,
    update_time: 1759000100,
    conversation_id: "conv-1",
    current_node: "a2",
    mapping: {
      root: node("root", null, ["sys"], null),
      sys: node("sys", "root", ["u1", "u1b"], msg("system", [""], { metadata: { is_visually_hidden_from_conversation: true } })),
      u1: node("u1", "sys", ["a1"], msg("user", ["舊的問題"])),
      a1: node("a1", "u1", [], msg("assistant", ["舊的回答"])),
      u1b: node("u1b", "sys", ["t1"], msg("user", ["睡眠癱瘓是什麼？", { content_type: "image_asset_pointer" }])),
      t1: node("t1", "u1b", ["th"], msg("assistant", ["search(...)"], { recipient: "browser" })),
      th: node("th", "t1", ["a2a"], { ...msg("assistant", []), content: { content_type: "thoughts", thoughts: [] } }),
      a2a: node("a2a", "th", ["a2"], msg("assistant", ["是 REM 期的現象。"], { metadata: { model_slug: "gpt-4o" } })),
      a2: node("a2", "a2a", [], msg("assistant", ["通常幾秒到幾分鐘。"])),
    },
  },
  { title: "空的", mapping: { r: node("r", null, [], null) } },
];

const claude = [
  {
    uuid: "c-1",
    name: "",
    created_at: "2026-09-30T01:00:00Z",
    updated_at: "2026-09-30T02:00:00Z",
    chat_messages: [
      { sender: "human", text: "腦幹的功能？", content: [{ type: "text", text: "腦幹的功能？" }], attachments: [{ file_name: "筆記.pdf" }], created_at: "2026-09-30T01:00:00Z" },
      { sender: "assistant", text: "", content: [{ type: "thinking", thinking: "…" }, { type: "text", text: "控制呼吸與心跳。" }] },
    ],
  },
  { uuid: "c-2", name: "舊格式", chat_messages: [{ sender: "human", text: "hi" }, { sender: "assistant", text: "hello" }] },
];

describe("ChatGPT 匯出檔", () => {
  it("沿著畫面上的分支，只搬文字；工具、思考、隱藏的訊息不搬，同一個人連續的合成一則", () => {
    const [c, ...rest] = parseChatGpt(gpt);
    expect(rest).toHaveLength(0);
    expect(c).toMatchObject({ title: "睡眠癱瘓", origin: "chatgpt", origin_id: "conv-1", created_at: 1759000000500, updated_at: 1759000100000 });
    expect(c.messages.map((m) => [m.role, m.content])).toEqual([
      ["user", "睡眠癱瘓是什麼？\n〔圖片〕"],
      ["assistant", "是 REM 期的現象。\n\n通常幾秒到幾分鐘。"],
    ]);
    expect(c.messages[1].ai_model).toBe("gpt-4o");
  });

  it("沒有 current_node 時走最後一個分支", () => {
    const g = structuredClone(gpt[0]) as Record<string, unknown>;
    delete g.current_node;
    expect(parseChatGpt([g])[0].messages[0].content).toContain("睡眠癱瘓是什麼");
  });
});

describe("Claude 匯出檔", () => {
  it("新格式取文字區塊；舊格式取 text；沒有名稱用第一個問題", () => {
    const [a, b] = parseClaude(claude);
    expect(a).toMatchObject({ title: "腦幹的功能？", origin: "claude", origin_id: "c-1", created_at: Date.parse("2026-09-30T01:00:00Z") });
    expect(a.messages.map((m) => m.content)).toEqual(["腦幹的功能？", "控制呼吸與心跳。"]);
    expect(b.messages.map((m) => [m.role, m.content])).toEqual([["user", "hi"], ["assistant", "hello"]]);
  });

  it("舊格式的附件留下檔名", () => {
    const [c] = parseClaude([{ uuid: "x", name: "a", chat_messages: [{ sender: "human", text: "看這份", attachments: [{ file_name: "食譜.pdf" }] }] }]);
    expect(c.messages[0].content).toBe("看這份\n〔食譜.pdf〕");
  });
});

describe("讀取匯出檔", () => {
  const enc = (v: unknown) => strToU8(JSON.stringify(v)).buffer as ArrayBuffer;

  it("自動辨認服務：json 與 zip 裡的 conversations.json", () => {
    expect(readExport("conversations.json", enc(gpt)).source?.id).toBe("chatgpt");
    const zip = zipSync({ "data/users.json": strToU8("[]"), "data/conversations.json": strToU8(JSON.stringify(claude)) });
    const r = readExport("export.zip", zip.buffer as ArrayBuffer);
    expect([r.source?.id, r.chats.length]).toEqual(["claude", 2]);
  });

  it("看不懂的檔案給出錯誤；文字檔當成貼上的文字", () => {
    expect(() => readExport("x.json", enc({ a: 1 }))).toThrow();
    expect(() => readExport("x.zip", zipSync({ "a.txt": strToU8("x") }).buffer as ArrayBuffer)).toThrow();
    const r = readExport("我的對話.md", strToU8("User: 問題\nAssistant: 回答").buffer as ArrayBuffer);
    expect(r.source).toBeNull();
    expect(r.chats[0]).toMatchObject({ title: "我的對話", origin: "paste" });
  });

  it("每個來源都有偵測與解析", () => {
    for (const s of SOURCES) expect(s.parse([])).toEqual([]);
  });
});

describe("貼上的對話", () => {
  it("ChatGPT 分享頁複製下來的文字（中文介面），標記前的頁面標題略過", () => {
    const c = parsePasted("ChatGPT - 睡眠癱瘓\n你說：\n睡眠癱瘓是什麼？\nChatGPT 說：\n是 REM 期的現象。\n\n通常幾秒。\n你說：\n會危險嗎？\nChatGPT 說：\n一般無害。", { url: "https://chatgpt.com/share/abc" })!;
    expect(c.messages.map((m) => [m.role, m.content])).toEqual([
      ["user", "睡眠癱瘓是什麼？"],
      ["assistant", "是 REM 期的現象。\n\n通常幾秒。"],
      ["user", "會危險嗎？"],
      ["assistant", "一般無害。"],
    ]);
    expect(c).toMatchObject({ title: "睡眠癱瘓是什麼？", origin: "paste", origin_url: "https://chatgpt.com/share/abc" });
  });

  it("英文標記、同一行接內容、Markdown 標題與粗體", () => {
    expect(parsePasted("You said:\nHi\nChatGPT said:\nHello")!.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(parsePasted("User: 問題一\nAssistant: 回答一\n第二行")!.messages.map((m) => m.content)).toEqual(["問題一", "回答一\n第二行"]);
    expect(parsePasted("## User\n問題\n## Claude\n回答")!.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(parsePasted("**Human:** 問題\n**Assistant:** 回答")!.messages.map((m) => m.content)).toEqual(["問題", "回答"]);
  });

  it("內文裡沒有冒號的「我」「AI」不會被當成標記", () => {
    const c = parsePasted("使用者：問\nAI：答案如下\n我覺得這樣不錯\nAI 是一種技術")!;
    expect(c.messages).toHaveLength(2);
    expect(c.messages[1].content).toBe("答案如下\n我覺得這樣不錯\nAI 是一種技術");
  });

  it("找不到標記時整段當成一則回答；空白回傳 null", () => {
    expect(parsePasted("一段沒有標記的文字\n第二行", { title: "自訂標題" })).toMatchObject({ title: "自訂標題", messages: [{ role: "assistant", content: "一段沒有標記的文字\n第二行" }] });
    expect(parsePasted("   \n ")).toBeNull();
  });
});

describe("isChatExportName", () => {
  it("zip 與 conversations(-NNN).json 交給對話搬家，其他照舊走文件分析", () => {
    expect(isChatExportName("C:\\Users\\a\\Downloads\\takeout-1-001.zip")).toBe(true);
    expect(isChatExportName("/home/a/conversations.json")).toBe(true);
    expect(isChatExportName("D:\\x\\Conversations-003.json")).toBe(true);
    expect(isChatExportName("D:\\x\\conversations.json\\data.json")).toBe(false);
    expect(isChatExportName("D:\\x\\report.pdf")).toBe(false);
  });
});

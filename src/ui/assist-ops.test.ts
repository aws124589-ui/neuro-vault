import { describe, expect, it } from "vitest";
import { parseReply, promisesOps } from "../ai/assist";
import { OP_IDS, type OpHooks, autoAllowed, colorOf, normalizeCode, parseBlocks, parseCell, relValue, resolveOp, statusValue } from "./assist-ops";

const nodes = new Map([
  ["a", { label: "N-01", title: "蘋果", cx: 3, cy: 7 }],
  ["b", { label: "N-02", title: "香蕉", cx: -1, cy: 0 }],
  ["c", { label: "N-03", title: "芒果, 愛文", cx: 12, cy: 12 }],
  ["d", { label: "D-01", title: "報告.pdf", cx: 0, cy: 0, file: true }],
  ["q", { label: "Q-01", title: "專案延期", cx: 0, cy: 0, type: "question" }],
  ["k", { label: "N-04", title: "人手不足", cx: 0, cy: 0, type: "cause" }],
]);
const tabs = [
  { id: "t2", name: "工作", protected: false },
  { id: "t3", name: "日記", protected: true },
];
const hooks = (locked = false, o: Partial<OpHooks> = {}): OpHooks =>
  ({
    findNode: (r: string) => [...nodes].find(([, n]) => n.label === r.toUpperCase() || n.title === r)?.[0] ?? null,
    nodeInfo: (id: string) => nodes.get(id) ?? null,
    linked: (x: string, y: string) => [x, y].sort().join() === "a,b",
    findTab: (name: string) => tabs.find((t) => t.name === name) ?? null,
    tabCount: () => 3,
    locked: () => locked,
    ...o,
  }) as unknown as OpHooks;

describe("AI 助手的代操作", () => {
  it("解析 [[do:…]]：認得的操作依序留下、去重、最多 20 步、超過的算出幾步沒列出；[#action:x] 也當成功能", () => {
    const raw =
      "我會幫你連起來並上色 [#action:overview]\n[[do:link|N-01|N-02]] [[do:color | 蘋果 | 綠]] [[do:link|N-01|N-02]] [[do:rm|x]]" +
      Array.from({ length: 25 }, (_, i) => `[[do:search|q${i}]]`).join("");
    const r = parseReply(raw, new Set(), OP_IDS);
    expect(r.text).toBe("我會幫你連起來並上色");
    expect(r.refs).toEqual([{ kind: "action", id: "overview" }]);
    expect(r.ops.slice(0, 2)).toEqual([
      { op: "link", args: ["N-01", "N-02"] },
      { op: "color", args: ["蘋果", "綠"] },
    ]);
    expect(r.ops.length).toBe(20);
    expect(r.dropped).toBe(7);
  });

  it("對照節點、顏色、分頁；對不到時說明原因", () => {
    const h = hooks();
    expect(resolveOp(h, "link", ["N-01", "香蕉"])).toMatchObject({ values: ["a", "b"], text: "⌁ 連結 N-01 「蘋果」 ↔ N-02 「香蕉」", error: undefined });
    expect(resolveOp(h, "color", ["n-01", "綠色"])).toMatchObject({ values: ["a", "#00ff9d"], text: "🎨 N-01 「蘋果」 改成綠色" });
    expect(resolveOp(h, "color", ["N-01", "金屬灰"])!.error).toBe("不認得的顏色「金屬灰」");
    expect(resolveOp(h, "link", ["N-01", "芭樂"])!.error).toBe("找不到節點「芭樂」");
    expect(resolveOp(h, "tab", ["工作"])).toMatchObject({ values: ["t2"] });
    expect(resolveOp(h, "add", ["新節點"])).toMatchObject({ values: ["新節點", ""], error: undefined });
    expect(resolveOp(h, "rename", ["N-01"])!.error).toBe("少了參數");
    expect(resolveOp(h, "nope", [])).toBeNull();
    // 同一次回答新增的節點：顯示時先不當成錯誤
    expect(resolveOp(h, "link", ["Go", "N-01"], new Set(["go"]))!.error).toBeUndefined();
    // 鎖定時不能改圖，但可以搜尋
    expect(resolveOp(hooks(true), "pin", ["N-01"])!.error).toBe("目前分頁鎖定中");
    expect(resolveOp(hooks(true), "search", ["x"])!.error).toBeUndefined();
  });

  it("一步指定好幾個節點：逗號、頓號都可以；標題裡有逗號時整段先當成一個標題", () => {
    const h = hooks();
    const r = resolveOp(h, "color", ["N-01、N-02, n-01", "藍"])!;
    expect(r).toMatchObject({ values: ["a,b", "#5c8aff"], count: 2, text: "🎨 N-01、N-02（2 個） 改成藍色" });
    expect(r.def.batch).toBe(true);
    expect(resolveOp(h, "pin", ["芒果, 愛文"])).toMatchObject({ values: ["c"], count: 1 });
    expect(resolveOp(h, "delete", ["N-01,芭樂"])!.error).toBe("找不到節點「芭樂」");
    // 一個連到好幾個
    expect(resolveOp(h, "link", ["N-01", "N-02,N-03"])!.peek!.links).toEqual([
      { a: "a", b: "b", cut: false },
      { a: "a", b: "c", cut: false },
    ]);
  });

  it("改內文：多出來的「|」算在內文裡、\\n 變成換行、按鈕下方顯示全文；文件節點不能改", () => {
    const h = hooks();
    const r = resolveOp(h, "body", ["N-01", "第一行\\n第二行", "還有 | 這段"])!;
    expect(r.values).toEqual(["a", "第一行\n第二行|還有 | 這段"]);
    expect(r.detail).toBe("第一行\n第二行|還有 | 這段");
    expect(r.text).toBe("📝 重寫 N-01 「蘋果」 的內文");
    expect(resolveOp(h, "append", ["D-01", "x"])!.error).toBe("文件節點、對話節點的內容來自檔案或對話紀錄，不能改");
  });

  it("連結理由要有連結；取消激活", () => {
    const h = hooks();
    expect(resolveOp(h, "reason", ["N-01", "N-02", "同一類水果"])).toMatchObject({ values: ["a", "b", "同一類水果"], error: undefined });
    expect(resolveOp(h, "reason", ["N-01", "N-03", "x"])!.error).toBe("這兩個節點之間沒有連結");
    expect(resolveOp(h, "deactivate", ["N-01,N-02"])).toMatchObject({ values: ["a,b"], text: "⚡ 取消激活 N-01、N-02（2 個）" });
  });

  it("區塊：座標、範圍、節點所在的區塊", () => {
    expect(parseBlocks("BLOCK 3,-2；4，-2")).toEqual([
      [3, -2],
      [4, -2],
    ]);
    expect(parseBlocks("0,0~1,1")).toEqual([
      [0, 0],
      [0, 1],
      [1, 0],
      [1, 1],
    ]);
    expect(parseBlocks("0,0~100,100")).toBeNull();
    expect(parseBlocks("左上角")).toBeNull();
    const h = hooks();
    expect(resolveOp(h, "zone", ["2,1", "紫"])).toMatchObject({ values: ["2,1", "#b06bff"], text: "▦ 區塊 BLOCK 2,1 塗成紫色" });
    // N-01 在格子 3,7 → 區塊 0,1；N-03 在 12,12 → 2,2
    expect(resolveOp(h, "unzone", ["N-01、N-03"])).toMatchObject({ values: ["0,1;2,2"], count: 2 });
    expect(resolveOp(h, "unzone", ["左上角"])!.error).toBe("看不懂的區塊「左上角」");
  });

  it("移動：格子座標或某個節點旁邊", () => {
    expect(parseCell("X 3 · Y -4")).toEqual([3, -4]);
    expect(parseCell("(5, 6)")).toEqual([5, 6]);
    expect(parseCell("中間")).toBeNull();
    const h = hooks();
    expect(resolveOp(h, "move", ["N-01,N-02", "X 3 · Y -4"])).toMatchObject({ values: ["a,b", "3,-4"], peek: { cells: [[3, -4]] } });
    expect(resolveOp(h, "near", ["N-01", "N-02"])).toMatchObject({ values: ["a", "b"], error: undefined });
    expect(resolveOp(h, "move", ["N-01", "中間"])!.error).toBe("看不懂的座標「中間」");
  });

  it("分頁：受保護的分頁不能複製或刪除，至少留一個；可以改名", () => {
    const h = hooks();
    expect(resolveOp(h, "deltab", ["工作"])).toMatchObject({ values: ["t2"], error: undefined });
    expect(resolveOp(h, "deltab", ["工作"])!.def).toMatchObject({ danger: true, confirm: "as.op.confirmTab" });
    expect(resolveOp(h, "deltab", ["日記"])!.error).toBe("受密碼保護的分頁只能自己手動操作");
    expect(resolveOp(h, "duptab", ["日記"])!.error).toBe("受密碼保護的分頁只能自己手動操作");
    expect(resolveOp(h, "renametab", ["日記", "私人"])!.error).toBeUndefined();
    expect(resolveOp(hooks(false, { tabCount: () => 1 }), "deltab", ["工作"])!.error).toBe("至少要保留 1 個分頁");
    expect(resolveOp(h, "movetab", ["工作", "第一"])!.error).toBe("看不懂的位置「第一」");
    expect(resolveOp(h, "movetab", ["工作", "2"])).toMatchObject({ values: ["t2", "2"] });
    // 同一次回答裡剛改名或新增的分頁：顯示時先不當成錯誤
    expect(resolveOp(h, "movetab", ["專案", "1"], new Set(["專案"]))!.error).toBeUndefined();
    // 分頁的操作不受目前分頁鎖定影響
    expect(resolveOp(hooks(true), "renametab", ["工作", "x"])!.error).toBeUndefined();
  });

  it("授權分頁自動執行的範圍：新增與補充；刪除、移除、改使用者寫的內容、分頁操作不算", () => {
    const h = hooks(false, { nodeInfo: (id: string) => (id === "b" ? { ...nodes.get("b")!, ai: true } : (nodes.get(id) ?? null)) });
    const ok = (op: string, args: string[]) => autoAllowed(h, resolveOp(h, op, args)!);
    for (const [op, args] of [
      ["add", ["新節點"]],
      ["link", ["N-01", "N-02"]],
      ["color", ["N-01,N-02", "藍"]],
      ["move", ["N-01", "3,4"]],
      ["zone", ["0,0", "綠"]],
      ["reason", ["N-01", "N-02", "x"]],
    ] as const)
      expect(ok(op, [...args]), op).toBe(true);
    // AI 建立的節點（N-02）可以改內文、改名；使用者寫的（N-01）不行
    expect(ok("body", ["N-02", "新內文"])).toBe(true);
    expect(ok("append", ["N-01", "補充"])).toBe(false);
    expect(ok("rename", ["N-01", "新名"])).toBe(false);
    for (const [op, args] of [
      ["delete", ["N-01"]],
      ["unlink", ["N-01", "N-02"]],
      ["unzone", ["0,0"]],
      ["renametab", ["工作", "x"]],
      ["deltab", ["工作"]],
      ["newtab", ["x"]],
      ["tab", ["工作"]],
    ] as const)
      expect(ok(op, [...args]), op).toBe(false);
    // 有錯的步驟不會自動執行
    expect(ok("color", ["芭樂", "藍"])).toBe(false);
  });

  it("安全操作沒有對應的標記", () => {
    for (const id of ["lock", "unlock", "password", "protect", "unprotect", "export"]) expect(OP_IDS.has(id)).toBe(false);
    // 「立即上鎖」也不給按鈕，只給打開「密碼與鎖定」
    expect(parseReply("請自己鎖定 [[action:lockAll]] [[action:lockMgr]]", new Set()).refs).toEqual([{ kind: "action", id: "lockMgr" }]);
  });

  it("滑鼠停在按鈕上要標出的對象：節點；連結的步驟是兩端（移除時標成要剪斷）", () => {
    const h = hooks();
    expect(resolveOp(h, "color", ["N-02", "綠"])!.peek).toMatchObject({ nodes: ["b"], links: [] });
    expect(resolveOp(h, "link", ["N-01", "N-02"])!.peek!.links).toEqual([{ a: "a", b: "b", cut: false }]);
    expect(resolveOp(h, "unlink", ["N-02", "蘋果"])!.peek!.links).toEqual([{ a: "b", b: "a", cut: true }]);
    // 有一端對不到時沒有連結可以畫
    expect(resolveOp(h, "unlink", ["N-01", "芭樂"])!.peek!.links).toEqual([]);
    expect(resolveOp(h, "search", ["x"])!.peek).toBeUndefined();
  });

  it("說了要動手的回答（需要補標記）", () => {
    expect(promisesOps("好的，我來幫你刪除「橘子」這個節點。")).toBe(true);
    expect(promisesOps("我來幫你固定「貓」和「狗」")).toBe(true);
    expect(promisesOps("Sure, I'll link them.")).toBe(true);
    expect(promisesOps("我會把「橘子」這個節點刪掉。")).toBe(true);
    expect(promisesOps("在「更多」選「清除本頁」即可。")).toBe(false);
  });

  it("顏色名稱中英文都認", () => {
    expect(colorOf("Purple")).toBe("#b06bff");
    expect(colorOf("紅色")).toBe("#ff6b3d");
    expect(colorOf("#AABBCC")).toBe("#aabbcc");
    expect(colorOf("彩虹")).toBeNull();
  });

  it("問題解決：原因、解法接在問題或原因上，子問題與排版要從問題開始；同一次新增的問題先不當成錯誤", () => {
    const h = hooks();
    expect(resolveOp(h, "cause", ["Q-01", "人力"])!.error).toBeUndefined();
    expect(resolveOp(h, "solution", ["N-04", "外包"])!.error).toBeUndefined();
    expect(resolveOp(h, "cause", ["N-01", "x"])!.error).toBe("原因、解法要接在問題或原因節點上");
    expect(resolveOp(h, "sub", ["N-04", "x"])!.error).toBe("要從問題節點開始");
    expect(resolveOp(h, "fishbone", ["N-01"])!.error).toBe("要從問題節點開始");
    expect(resolveOp(h, "tree", ["專案延期"])!.error).toBeUndefined();
    expect(resolveOp(h, "cause", ["蛋糕塌了", "烤箱溫度"], new Set(["蛋糕塌了"]))!.error).toBeUndefined();
    expect(resolveOp(h, "fishbone", ["蛋糕塌了"], new Set(["蛋糕塌了"]))!.error).toBeUndefined();
  });

  it("問題解決：狀態與關係類型的名稱中英文都認；原因沒有狀態", () => {
    expect(statusValue("question", "已解決")).toBe("solved");
    expect(statusValue("question", "In progress")).toBe("doing");
    expect(statusValue("question", "未解")).toBeNull();
    expect(statusValue("solution", "試過無效")).toBe("failed");
    expect(statusValue("solution", "已解決")).toBeUndefined();
    expect(relValue("原因")).toBe("cause_of");
    expect(relValue("子問題")).toBe("sub_of");
    expect(relValue("solves")).toBe("solves");
    expect(relValue("朋友")).toBeNull();
    const h = hooks();
    expect(resolveOp(h, "status", ["Q-01", "處理中"])!.error).toBeUndefined();
    expect(resolveOp(h, "status", ["N-04", "已解決"])!.error).toBe("N-04 沒有狀態（只有問題和解法有）");
    expect(resolveOp(h, "status", ["Q-01", "很好"])!.error).toBe("不認得的狀態「很好」");
    expect(resolveOp(h, "reltype", ["N-01", "N-02", "原因"])!.error).toBeUndefined();
    expect(resolveOp(h, "reltype", ["N-01", "N-03", "原因"])!.error).toBe("這兩個節點之間沒有連結");
  });

  it("程式碼節點：沒有 ``` 時整段包成程式碼；程式碼裡的 \\n 不換成換行", () => {
    expect(normalizeCode("```Python\nprint(1)\n```")).toBe("```python\nprint(1)\n```");
    expect(normalizeCode("print(1)\n")).toBe("```\nprint(1)\n```");
    const r = resolveOp(hooks(), "code", ["測試", "```js\nconsole.log(\"a\\nb\")\n```"])!;
    expect(r.error).toBeUndefined();
    expect(r.detail).toContain("a\\nb");
  });
});

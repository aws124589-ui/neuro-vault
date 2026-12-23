import { describe, expect, it } from "vitest";
import { type AssistState, buildMessages, parseReply, pickNamed, visibleText } from "./assist";
import { OP_IDS } from "../ui/assist-ops";
import { searchHelp } from "../help";

const state: AssistState = { lang: "繁體中文", tab: "我的筆記", locked: true, tabs: 3, nodes: 0, password: "basic", ai: "Ollama · qwen3", aiReady: true, mode: "瀏覽", authorized: false, titles: [], zones: [] };

describe("AI 助手", () => {
  it("訊息帶介面狀態、相關說明、功能清單與前幾輪；沒有任何筆記內容", () => {
    const items = searchHelp("忘記密碼", { lang: "zh-TW", limit: 2 });
    const history = Array.from({ length: 5 }, (_, i) => ({ q: `問${i}`, a: `答${i}` }));
    const msgs = buildMessages({ question: "忘記密碼怎麼辦", items, state, actions: [{ ref: "action:lockMgr", label: "密碼與鎖定" }], history });
    expect(msgs[0].role).toBe("system");
    expect(msgs[0].content).toContain("action:lockMgr｜密碼與鎖定");
    // 只帶最後 3 輪
    expect(msgs.slice(1, -1).map((m) => m.content)).toEqual(["問2", "答2", "問3", "答3", "問4", "答4"]);
    const last = msgs[msgs.length - 1].content;
    expect(last).toContain("「我的筆記」（鎖定中，0 個節點）；共 3 個分頁");
    expect(last).toContain("已設定（簡易加密）");
    expect(last).toContain("[#lock.forgot]");
    expect(last).toContain("【使用者的問題】\n忘記密碼怎麼辦");
  });

  it("沒找到說明時告訴 AI；AI 沒設定時狀態寫還沒設定", () => {
    const msgs = buildMessages({ question: "x", items: [], state: { ...state, aiReady: false }, actions: [], history: [] });
    expect(msgs[1].content).toContain("沒有找到相關的說明");
    expect(msgs[1].content).toContain("AI 模型：還沒設定");
  });

  it("解析標記：功能變按鈕、依據只留這次給的條目，其他的忽略", () => {
    const raw = "到「設定 → 密碼與鎖定」設定密碼 [#lock.setup]。忘了就救不回來 [#lock.forgot][#nope]\n\n[[action:lockMgr]] [[set:lock]] [[action:lockMgr]] [[action:rm-rf]] [[set:nope]]";
    const r = parseReply(raw, new Set(["lock.setup", "lock.forgot"]));
    expect(r.cites).toEqual(["lock.setup", "lock.forgot"]);
    expect(r.refs).toEqual([
      { kind: "action", id: "lockMgr" },
      { kind: "set", id: "lock" },
    ]);
    expect(r.text).toBe("到「設定 → 密碼與鎖定」設定密碼。忘了就救不回來");
  });

  it("串流中藏起還沒收完的標記", () => {
    expect(visibleText("步驟一 [[act")).toBe("步驟一");
    expect(visibleText("看這裡 [#lock.se")).toBe("看這裡");
    expect(visibleText("陣列 a[0] 不受影響")).toBe("陣列 a[0] 不受影響");
  });

  it("節點附格子座標與固定標記；上色的區塊；指名的節點內文另外一段", () => {
    const open: AssistState = {
      ...state,
      locked: false,
      nodes: 2,
      titles: [
        { label: "N-01", title: "蘋果", cx: 3, cy: -2, pinned: true },
        { label: "N-02", title: "香蕉", cx: 0, cy: 0, pinned: false },
      ],
      zones: [{ bx: 0, by: -1, color: "藍色" }],
    };
    const plain = buildMessages({ question: "x", items: [], state: open, actions: [], history: [] });
    const last = plain[plain.length - 1].content;
    expect(last).toContain("N-01｜蘋果｜3,-2｜📌\nN-02｜香蕉｜0,0");
    expect(last).toContain("0,-1｜藍色");
    expect(last).not.toContain("指名的節點內文");
    const named = buildMessages({ question: "重寫 N-01", items: [], state: open, actions: [], history: [], bodies: [{ label: "N-01", title: "蘋果", body: "紅色的水果" }] });
    expect(named[named.length - 1].content).toContain("】\nN-01｜蘋果\n紅色的水果");
    // 鎖定時什麼都不給
    const locked = buildMessages({ question: "x", items: [], state: { ...open, locked: true }, actions: [], history: [], bodies: [{ label: "N-01", title: "蘋果", body: "紅色的水果" }] });
    expect(locked[locked.length - 1].content).not.toContain("紅色的水果");
    expect(locked[locked.length - 1].content).not.toContain("蘋果");
  });

  it("問題裡指名的節點：編號（N-5、n05 都認）與完整標題，依出現順序，長標題優先", () => {
    const nodes = [
      { label: "N-01", title: "機器學習" },
      { label: "N-02", title: "學習" },
      { label: "N-05", title: "貓" },
      { label: "N-07", title: "深度學習" },
    ];
    expect(pickNamed("把深度學習和 n5 的內文重寫", nodes)).toEqual(["N-07", "N-05"]);
    expect(pickNamed("補充機器學習", nodes)).toEqual(["N-01"]);
    expect(pickNamed("N-09 和 COVID-19 不算", nodes)).toEqual([]);
    expect(pickNamed("N-01 N-02 N-05 N-07", nodes)).toEqual(["N-01", "N-02", "N-05"]);
  });

  it("內文的標記可以換行；串流中還沒收完的內文標記整段藏起來", () => {
    const r = parseReply("好的。\n[[do:body|N-01|第一行\n第二行]]", new Set(), OP_IDS);
    expect(r.ops).toEqual([{ op: "body", args: ["N-01", "第一行\n第二行"] }]);
    expect(r.text).toBe("好的。");
    expect(visibleText("好的。\n[[do:body|N-01|第一行\n第二")).toBe("好的。");
  });

  it("程式碼節點：參數裡可以有 a[i]，``` 裡的「]]」「|」不會切斷標記；串流中藏起整段", () => {
    const code = "```python\ndef sieve(n):\n    is_prime = [True] * (n + 1)\n    return [i for i in range(2, n + 1) if is_prime[i]]\nprint(a | b, \"x\\ny\")\n```";
    const r = parseReply(`新增一個程式碼節點：\n[[do:code|質數篩法（到10000）|${code}]] [[action:chat]]`, new Set(), OP_IDS);
    expect(r.ops).toEqual([{ op: "code", args: ["質數篩法（到10000）", code] }]);
    expect(r.refs).toEqual([{ kind: "action", id: "chat" }]);
    expect(r.text).toBe("新增一個程式碼節點：");
    // 沒有 ``` 時，單獨的「]」也可以
    expect(parseReply("[[do:add|陣列|用 a[0] 取第一個]]", new Set(), OP_IDS).ops).toEqual([{ op: "add", args: ["陣列", "用 a[0] 取第一個"] }]);
    expect(visibleText("好。\n[[do:code|x|```python\na = [1]\n")).toBe("好。");
  });
});

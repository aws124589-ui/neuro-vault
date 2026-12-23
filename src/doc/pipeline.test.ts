import { describe, expect, it } from "vitest";
import { UserError } from "./errors";
import { type Concept, analyze, applyConsolidate, chunkK, isPlaceholderTitle, locateQuote, makeChunks, mergeConcepts, pagesToLocs, parseRelate, titleSim, topByCount, truncatedNote } from "./pipeline";
import type { DocSource } from "./read";
import { decodeText } from "./text";

const page = (n: number, text: string) => ({ loc_kind: "page" as const, n, text });

describe("makeChunks", () => {
  it("依上下文長度切段，每段記錄涵蓋的頁碼範圍", () => {
    const para = "字".repeat(1000);
    const units = [1, 2, 3, 4].map((n) => page(n, `${para}\n\n${para}`));
    const { chunks, total, truncated } = makeChunks(units, 8192); // 每段約 3686 字
    expect(total).toBe(8000);
    expect(truncated).toBe(false);
    expect(chunks.map((c) => c.label)).toEqual(["p.1–2", "p.2–3", "p.4"]);
    expect(chunks[1].loc).toEqual({ loc_kind: "page", loc_start: 2, loc_end: 3 });
  });

  it("沒有頁碼的文件用「第 N 部分」", () => {
    const { chunks } = makeChunks([{ loc_kind: "none", n: null, text: "a\n\nb" }], 8192);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].label).toBe("第 1 部分");
    expect(chunks[0].loc.loc_kind).toBe("none");
  });

  it("超過 15 萬字就截斷", () => {
    const big = Array.from({ length: 200 }, (_, i) => page(i + 1, "字".repeat(1000)));
    const r = makeChunks(big, 32768);
    expect(r.truncated).toBe(true);
    expect(r.total).toBeLessThanOrEqual(150_000);
    expect(r.all).toBe(200_000);
    // 說明不算頁碼標記：分析了 75%、到第 150 頁、後面 5 萬字沒分析
    expect(truncatedNote(r)).toContain("75%");
    expect(truncatedNote(r)).toContain("p.150");
    expect(truncatedNote(r)).toContain("50,000");
  });

  it("超過段數上限時，丟掉的段不算進分析的字數", () => {
    const many = Array.from({ length: 40 }, (_, i) => page(i + 1, "字".repeat(1400)));
    const r = makeChunks(many, 2048); // 每段 1500 字，一頁一段
    expect(r.chunks).toHaveLength(30);
    expect(r.total).toBe(30 * 1400);
    expect(r.all).toBe(40 * 1400);
  });
});

describe("頁碼標記", () => {
  it("切段時在每頁內容前加上標記", () => {
    const { chunks } = makeChunks([page(1, "甲"), page(2, "乙")], 8192);
    expect(chunks[0].text).toBe("〔p.1〕\n甲\n\n〔p.2〕\n乙");
  });

  it("pagesToLocs 只接受段落範圍內的頁碼，連續的頁合成範圍", () => {
    const chunk = { loc_kind: "page" as const, loc_start: 3, loc_end: 8 };
    expect(pagesToLocs([5, 3, 4, 7, 99, "p.8"], chunk)).toEqual([
      { loc_kind: "page", loc_start: 3, loc_end: 5 },
      { loc_kind: "page", loc_start: 7, loc_end: 8 },
    ]);
    expect(pagesToLocs(undefined, chunk)).toEqual([chunk]);
    expect(pagesToLocs([1, 2], chunk)).toEqual([chunk]);
    const none = { loc_kind: "none" as const, loc_start: null, loc_end: null };
    expect(pagesToLocs([3], none)).toEqual([none]);
  });
});

describe("mergeConcepts", () => {
  it("標題正規化後相同就合併，出處全部保留", () => {
    const l1 = { loc_kind: "page" as const, loc_start: 1, loc_end: null };
    const l2 = { loc_kind: "page" as const, loc_start: 5, loc_end: 6 };
    const m = mergeConcepts([
      { title: "深度 學習", summary: "短", loc: l1, sec: 0 },
      { title: "深度學習", summary: "比較長的摘要內容", loc: l2, sec: 1 },
      { title: "其他", summary: "x", loc: l1, sec: 0 },
    ]);
    expect(m).toHaveLength(2);
    expect(m[0]).toMatchObject({ title: "深度 學習", count: 2, locs: [l1, l2] });
    expect(m[0].summary.startsWith("比較長的摘要內容")).toBe(true);
  });
});

const concept = (title: string, count = 1, order = 0): Concept => ({ title, summary: title + "的說明", locs: [], count, order, sec: 0 });

describe("整併與關聯", () => {
  const items = ["甲", "乙", "丙", "丁", "戊"].map((t, i) => concept(t, 5 - i, i));

  it("applyConsolidate 依編號合併，出處與次數加總", () => {
    const r = applyConsolidate({ keep: [{ ids: [1, 2], title: "甲乙" }, { ids: [3] }, { ids: [4] }, { ids: [5] }] }, items, 10);
    expect(r.map((c) => c.title)).toEqual(["甲乙", "丙", "丁", "戊"]);
    expect(r[0].count).toBe(9);
  });

  it("applyConsolidate：名稱和成員都不像（分類名稱）時不合併；有像的成員時內文從它開始", () => {
    const news = [concept("桂冠巧克力停產"), concept("疫後旅遊需求"), concept("GPT-3 語言模型"), concept("低密度膽固醇"), concept("台灣經濟成長")];
    const r = applyConsolidate({ keep: [{ ids: [1, 4], title: "健康與消費趨勢" }, { ids: [3, 2], title: "疫後旅遊" }, { ids: [5] }] }, news, 10);
    expect(r.map((c) => c.title)).toEqual(["桂冠巧克力停產", "低密度膽固醇", "疫後旅遊", "台灣經濟成長"]);
    expect(r[2].summary.startsWith("疫後旅遊需求的說明")).toBe(true);
  });

  it("applyConsolidate 結果太少時丟出錯誤；topByCount 依次數挑選並維持原順序", () => {
    expect(() => applyConsolidate({ keep: [{ ids: [1] }] }, items, 3)).toThrow();
    expect(topByCount(items, 3).map((c) => c.title)).toEqual(["甲", "乙", "丙"]);
  });

  it("titleSim：有共同的字才算像", () => {
    expect(titleSim("疫後旅遊", "疫後旅遊需求")).toBeGreaterThan(0.5);
    expect(titleSim("健康與消費趨勢", "桂冠巧克力停產")).toBe(0);
    expect(titleSim("甲乙", "甲")).toBeGreaterThan(0);
  });

  it("parseRelate 略過不合法、自連、重複的關聯", () => {
    const r = parseRelate({ title: "主題", links: [{ a: 1, b: 2, reason: "因果" }, { a: 2, b: 1 }, { a: 3, b: 3 }, { a: 9, b: 1 }] }, 3);
    expect(r.links).toEqual([{ a: 0, b: 1, reason: "因果" }]);
    expect(r.title).toBe("主題");
  });
});

describe("analyze（用假的 AI）", () => {
  const src: DocSource = { kind: "text", units: [page(1, "第一頁內容"), page(2, "第二頁內容")], pageCount: 2, mime: "application/pdf", scanned: false };
  const base = { fileName: "報告.pdf", maxNodes: 24, ctx: 8192, step: () => {}, log: () => {}, aborted: () => false };

  it("逐段抽取後合併並建立關聯", async () => {
    let calls = 0;
    const r = await analyze(src, {
      ...base,
      async ask(msgs) {
        calls++;
        const text = msgs[1].content;
        if (text.includes("請完成三件事")) return { title: "年度報告", summary: "總結", links: [{ a: 1, b: 2, reason: "相關" }] };
        return { concepts: [{ title: "甜度", summary: "成長 20%", pages: [1] }, { title: "糖量", summary: "下降" }] };
      },
    });
    expect(calls).toBe(2); // 兩頁在同一段，加上一次關聯
    expect(r.title).toBe("年度報告");
    expect(r.concepts.map((c) => [c.title, c.locs])).toEqual([
      ["甜度", [{ loc_kind: "page", loc_start: 1, loc_end: null }]],
      ["糖量", [{ loc_kind: "page", loc_start: 1, loc_end: 2 }]],
    ]);
    expect(r.links).toHaveLength(1);
  });

  it("摘錄對得上原文時用摘錄所在的頁，對不上的捨棄", async () => {
    const two: DocSource = { ...src, units: [page(1, "甜度在今年大幅成長了百分之二十"), page(2, "原料用量比去年下降三成")] };
    const r = await analyze(two, {
      ...base,
      async ask(msgs) {
        if (msgs[1].content.includes("請完成三件事")) return { title: "t", summary: "", links: [] };
        return {
          concepts: [
            { title: "糖量", summary: "下降", pages: [1, 2], quote: "「原料用量 比去年下降三成」。" },
            { title: "甜度", summary: "成長", pages: [1], quote: "甜度暴增一倍的捏造句子" },
          ],
        };
      },
    });
    expect(r.concepts[0].locs).toEqual([
      { loc_kind: "page", loc_start: 2, loc_end: null, quote: "「原料用量 比去年下降三成」。" },
      { loc_kind: "page", loc_start: 1, loc_end: 2 },
    ]);
    expect(r.concepts[1].locs).toEqual([{ loc_kind: "page", loc_start: 1, loc_end: null }]);
  });

  it("單段失敗會重試一次，還失敗就略過；全部失敗時提示", async () => {
    await expect(analyze(src, { ...base, ask: async () => Promise.reject(new Error("格式錯誤")) })).rejects.toThrow(/沒有回傳任何可用的內容/);
  });

  it("併發：好幾段同時送出，回來的順序打亂，結果和一次一段相同", async () => {
    const long: DocSource = { ...src, units: [1, 2, 3, 4, 5, 6].map((n) => page(n, `第${n}頁`.repeat(800))) };
    const run = async (parallel: number) => {
      let running = 0;
      let peak = 0;
      const r = await analyze(long, {
        ...base,
        parallel,
        async ask(msgs) {
          const text = msgs[1].content;
          if (text.includes("請完成三件事")) return { title: "t", summary: "", links: [] };
          peak = Math.max(peak, ++running);
          const n = Number(/第(\d)頁/.exec(text)![1]);
          // 前面的段落比較慢回來
          await new Promise((res) => setTimeout(res, (7 - n) * 3));
          running--;
          return { concepts: [{ title: `概念${n}`, summary: "s", pages: [n] }] };
        },
      });
      return { titles: r.concepts.map((c) => c.title), peak };
    };
    const one = await run(1);
    const many = await run(3);
    expect(one.titles.length).toBeGreaterThan(1);
    expect(many.titles).toEqual(one.titles);
    expect(one.peak).toBe(1);
    expect(many.peak).toBeGreaterThan(1);
  });

  it("中止時停下", async () => {
    await expect(analyze(src, { ...base, aborted: () => true, ask: async () => ({}) })).rejects.toBeInstanceOf(UserError);
  });

  it("以圖片為主的頁：文字段之外，每頁再以圖片送一次，出處是那一頁", async () => {
    const withPics: DocSource = { ...src, images: [{ loc_kind: "page", n: 2, b64: "AAAA" }] };
    const sent: string[][] = [];
    const r = await analyze(withPics, {
      ...base,
      async ask(msgs) {
        const last = msgs[msgs.length - 1];
        if (last.content.includes("請完成三件事")) return { title: "t", summary: "", links: [] };
        sent.push(last.images ?? []);
        return last.images?.length ? { concepts: [{ title: "圖表", summary: "圖裡的內容" }] } : { concepts: [{ title: "文字", summary: "s", pages: [1] }] };
      },
    });
    expect(sent).toEqual([[], ["AAAA"]]);
    expect(r.concepts.find((c) => c.title === "圖表")?.locs).toEqual([{ loc_kind: "page", loc_start: 2, loc_end: null }]);
  });
});

describe("locateQuote", () => {
  const text = "〔p.4〕\n前言文字。\n\n〔p.5〕\n烤箱溫 升高 5% 將使蛋糕高度減少 1.2 公分。";
  it("忽略空白與引號差異，並找出所在頁", () => {
    expect(locateQuote(text, "烤箱溫升高5%將使蛋糕高度減少")).toMatchObject({ kind: "page", page: 5 });
  });
  it("太短或不在內文裡的摘錄不接受", () => {
    expect(locateQuote(text, "升溫")).toBeNull();
    expect(locateQuote(text, "烤箱溫降低將使蛋糕高度增加")).toBeNull();
  });
  it("沒有頁碼標記時仍然接受，但沒有頁碼", () => {
    expect(locateQuote("純文字檔的內容在這裡", "純文字檔的內容")).toMatchObject({ kind: null, page: null });
  });
});

describe("decodeText", () => {
  it("UTF-8、BOM 與 Big5", () => {
    expect(decodeText(new TextEncoder().encode("中文"))).toBe("中文");
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("有 BOM")]))).toBe("有 BOM");
    // 「中文」的 Big5 編碼
    expect(decodeText(new Uint8Array([0xa4, 0xa4, 0xa4, 0xe5]))).toBe("中文");
  });
});

describe("自動整理檔案的拆解方式", () => {
  const src2: DocSource = { kind: "text", mime: "text/plain", pageCount: null, scanned: false, units: [{ loc_kind: "none", n: null, text: "2020 年創立。2022 年上市。" }] } as unknown as DocSource;
  const opts = { fileName: "f.txt", maxNodes: 12, ctx: 8192, step: () => {}, log: () => {}, aborted: () => false };
  it("問答卡片用自己的提示詞，節點之間不連（只連總覽）", async () => {
    let head = "";
    const r = await analyze(src2, {
      ...opts,
      mode: "qa",
      async ask(msgs) {
        if (msgs[1].content.includes("請完成三件事")) return { title: "t", summary: "s", links: [{ a: 1, b: 2, reason: "x" }] };
        head = msgs[1].content;
        return { concepts: [{ title: "何時創立？", summary: "2020 年" }, { title: "何時上市？", summary: "2022 年" }] };
      },
    });
    expect(head).toContain("問答卡片");
    expect(r.links).toEqual([]);
  });
  it("時間線依先後串成一條線", async () => {
    const r = await analyze(src2, {
      ...opts,
      mode: "timeline",
      async ask(msgs) {
        if (msgs[1].content.includes("請完成三件事")) return { title: "t", summary: "s", links: [] };
        return { concepts: [{ title: "2020 創立", summary: "" }, { title: "2022 上市", summary: "" }, { title: "2023 擴張", summary: "" }] };
      },
    });
    expect(r.links.map((l) => [l.a, l.b])).toEqual([
      [0, 1],
      [1, 2],
    ]);
  });
});

describe("chunkK", () => {
  it("整份文件只有一段時，上限跟著長度放寬，不再固定最多 6 個", () => {
    // 7000 字、設定 24 個：以前問「2～6 個」
    expect(chunkK(7000, 24, 1)).toEqual({ k: 12, min: 5 });
  });
  it("段數多時照總數平均分；短的段至少 2 個", () => {
    expect(chunkK(7000, 24, 10)).toEqual({ k: 4, min: 4 });
    expect(chunkK(300, 24, 1)).toEqual({ k: 6, min: 2 });
  });
});

describe("isPlaceholderTitle", () => {
  it("擋掉照抄格式範例的名稱，一般名稱照常", () => {
    expect(isPlaceholderTitle("標題")).toBe(true);
    expect(isPlaceholderTitle(" Title ")).toBe(true);
    expect(isPlaceholderTitle("新概念")).toBe(false);
    expect(isPlaceholderTitle("膨脹度門檻")).toBe(false);
  });
});

/**
 * AI 自動處理的流程（清單驅動：新增一個流程只要在 FLOWS 加一筆，並補上介面文字與說明 Q&A）。
 *
 * 只能在「授權給 AI 自動操作」的分頁執行（見 authorize.ts），執行時不再逐步確認，所以流程只能做：
 * 新增節點、新增連結、補 AI 建立的節點的內文、上色、排列。
 * 不能刪除、不能覆蓋使用者寫的內文、不能改標題——這些流程拿不到對應的 hooks。
 *
 * 一次執行由 src/ui/auto-run.ts 包成一個復原點；流程只要定期檢查 ctx.stopped()（使用者按停止、
 * 換了分頁或分頁被鎖上都算），並用 ctx.request() 取得 AI 請求 id（停止時會被取消）。
 */
import { type BodyRef, type RefSource, buildBodyPrompt, cleanBody } from "../ai/body";
import { chatJson, chatLogprobs, chatStream, isAborted } from "../ai/client";
import { boostBody } from "../ai/boost-run";
import { BOOST_DEF, BOOST_MAX, BOOST_MIN } from "../ai/boost-level";
import { buildJudgePrompt, buildReviewPrompt, parseReview, parseVerdict } from "../ai/clue";
import { candidates, importance, shortestPath } from "../graph/clues";
import { type EvolveHints, branchStarts, buildEvolvePrompt, buildIdeasPrompt, evolveAngles, parseIdeas, pickFar, pickIdeas, usesIdea } from "../ai/evolve";
import { GraphStreamParser, type Ref } from "../ai/graph-stream";
import { type Key, t } from "../i18n";
import { type OverviewRow, isShortAi } from "../ui/overview-rows";
import { pool, serial } from "../core/pool";

/** 流程能用的操作：只有新增與補充 */
export interface FlowHooks {
  rows(): OverviewRow[];
  aiContext(id: string): { title: string; body: string; refs: BodyRef[]; source: RefSource } | null;
  /** 覆蓋內文：只接受 AI 建立的節點（呼叫端過濾），回傳寫入幾個 */
  applyBodies(bodies: Map<string, string>): Promise<number>;
  /** 兩個節點之間是否已經有連結 */
  linked(a: string, b: string): boolean;
  /** 所有連結（兩端的節點 id） */
  links(): [string, string][];
  /** 新增 AI 節點，放在 near 旁邊（給多個時放在它們中間）；confidence 是 AI 的把握（0～1）；回傳 id */
  addNode(title: string, body: string, near: string | string[] | null, confidence?: number | null): Promise<string | null>;
  /** 新增 AI 連結；已經連著時回傳 false */
  addLink(a: string, b: string, why: string): Promise<boolean>;
  /** 個人知識庫的嵌入模型設定好了（演化資料的聯想實驗用） */
  canEmbed?(): boolean;
  /** 轉成正規化的向量（順序相同）；中途停止回傳 null */
  embed?(items: { id: string; label: string; title: string; body: string }[]): Promise<ArrayLike<number>[] | null>;
}

export interface RunResult {
  /** 新增的節點 id */
  added: string[];
  /** 補了內文的節點 id */
  filled: string[];
  links: number;
  /** 失敗的 AI 呼叫次數 */
  failed: number;
  /** 報告裡逐條列出的說明（例如每一輪長了什麼） */
  lines: string[];
  /** 可以在圖上亮出的線索鏈（線索推理的發現）：ids 依序經過的節點、why[i] 是第 i 段的理由 */
  chains?: { label: string; ids: string[]; why: string[] }[];
}

export interface RunCtx {
  hooks: FlowHooks;
  stopped(): boolean;
  /** 新的 AI 請求 id（按停止時會取消所有還在跑的） */
  request(): string;
  /** 同時最多送出幾個 AI 請求（線上服務的併發；沒給時一次一個） */
  parallel?: number;
  progress(done: number, total: number, text: string): void;
  result: RunResult;
}

export interface FlowParam {
  id: string;
  /** number（預設）是數字輸入框；bool 是勾選框（值是 0／1）；choice 是下拉選單（值是 options 的索引） */
  kind?: "number" | "bool" | "choice";
  /** choice 的選項 */
  options?: Key[];
  /** 和設定共用的值（打開時從設定讀、開始時寫回）：boost＝增強補齊的強度 */
  shared?: "boost";
  label: Key;
  hint?: Key;
  min: number;
  max: number;
  def: number;
  /** 放在「進階設定」頁（不放在基本設定頁）；兩頁的參數都會生效 */
  advanced?: boolean;
}

export interface Flow {
  id: string;
  icon: string;
  label: Key;
  desc: Key;
  params: FlowParam[];
  /** 有 advanced 參數時，對話框上方「基本設定／進階設定」兩頁的名稱，與進階設定頁的說明 */
  modes?: { basic: Key; advanced: Key; desc: Key };
  /** 不能執行的原因（例如沒有可處理的節點）；可以執行時回傳 null */
  check(h: FlowHooks): { key: Key; vars?: Record<string, string | number> } | null;
  run(ctx: RunCtx, params: Record<string, number>): Promise<void>;
}

/** 補齊方式的選項：fill 參數的值（演化資料多一個「不補」放在最前面） */
const FILL_OPTS: Key[] = ["auto.p.fill.normal", "auto.p.fill.boost"];
/** 增強補齊的強度（和節點面板、總覽共用） */
const boostParam: FlowParam = { id: "boost", label: "auto.p.boost", hint: "auto.p.boost.hint", min: BOOST_MIN, max: BOOST_MAX, def: BOOST_DEF, shared: "boost" };

/**
 * 請 AI 補齊這些節點的內文（線上服務可以同時好幾個），最後整批寫入；回傳補了幾個。prefix 放在進度文字前面（例如「第 2 輪 · 補內文」）。
 * boost 大於 0 時用增強補齊（問 boost 題）；同時處理好幾個節點，所以每個節點的題目一題一題問，總請求數不超過併發上限
 */
async function fillBodies(ctx: RunCtx, list: OverviewRow[], prefix = "", boost = 0): Promise<number> {
  const out = new Map<string, string>();
  let done = 0;
  await pool(
    list,
    ctx.parallel ?? 1,
    async (r) => {
      ctx.progress(done, list.length, prefix + (r.title || r.label));
      const cx = ctx.hooks.aiContext(r.id);
      try {
        if (!cx) return;
        const text = boost
          ? await boostBody(cx, boost, { request: () => ctx.request(), parallel: 1, stopped: () => ctx.stopped() })
          : cleanBody(await chatStream(buildBodyPrompt(cx.title, cx.body, cx.refs, cx.source), () => {}, { requestId: ctx.request(), feature: "body" }));
        if (text?.trim()) out.set(r.id, text);
        else if (boost && !ctx.stopped()) ctx.result.failed++;
      } catch (e) {
        if (!isAborted(e)) ctx.result.failed++;
      } finally {
        // 做完也要更新：併發數比節點多時，全部一開始就送出，只在開始時更新的話進度會停在第一個
        ctx.progress(++done, list.length, prefix + (r.title || r.label));
      }
    },
    ctx.stopped,
  );
  ctx.progress(list.length, list.length, "");
  if (!out.size || !(await ctx.hooks.applyBodies(out))) return 0;
  ctx.result.filled.push(...out.keys());
  return out.size;
}

/** 補齊簡短內文：AI 建立、內文簡短的節點，逐一請 AI 補成完整內文 */
const fillFlow: Flow = {
  id: "fill",
  icon: "✨",
  label: "auto.f.fill",
  desc: "auto.f.fill.desc",
  params: [
    { id: "max", label: "auto.p.maxNodes", hint: "auto.p.maxNodes.hint", min: 1, max: 200, def: 50 },
    { id: "mode", kind: "choice", options: FILL_OPTS, label: "auto.p.fillMode", hint: "auto.p.fillMode.hint", min: 0, max: 1, def: 0 },
    boostParam,
  ],
  check: (h) => (h.rows().some(isShortAi) ? null : { key: "auto.f.fill.none" }),
  async run(ctx, p) {
    await fillBodies(ctx, ctx.hooks.rows().filter(isShortAi).slice(0, p.max), "", p.mode === 1 ? p.boost : 0);
  },
};

/** 可以展開的節點：程式碼與文件節點不展開 */
const expandable = (r: OverviewRow) => r.type !== "code" && r.type !== "file" && r.type !== "chat";

/**
 * 演化資料：一輪一輪往外長。
 * 每一輪對上一輪新長出的節點（第一輪是全部，連結多的先）逐一請 AI 展開出新的子概念並連起來，
 * 再把新節點裡內文簡短的補齊；某一輪沒有長出新節點就停（已經飽和）。
 * 聯想實驗（勾選才做）：① 猶豫處分岔 ② 遠親聯想 ③ 發散再收斂，報告逐輪列出各自的貢獻。
 */
/** 發散時請 AI 列幾個點子 */
const IDEAS = 12;
/** 分岔時每個節點最多多長幾個 */
const BRANCH_MAX = 3;
const evolveFlow: Flow = {
  id: "evolve",
  icon: "🌱",
  label: "auto.f.evolve",
  desc: "auto.f.evolve.desc",
  modes: { basic: "auto.f.evolve.basic", advanced: "auto.f.evolve.adv", desc: "auto.f.evolve.advDesc" },
  params: [
    { id: "rounds", label: "auto.p.rounds", hint: "auto.p.rounds.hint", min: 1, max: 10, def: 3 },
    { id: "perNode", label: "auto.p.perNode", hint: "auto.p.perNode.hint", min: 1, max: 8, def: 3 },
    { id: "maxNew", label: "auto.p.maxNew", hint: "auto.p.maxNew.hint", min: 1, max: 300, def: 40 },
    { id: "angles", kind: "bool", label: "auto.p.angles", hint: "auto.p.angles.hint", min: 0, max: 1, def: 1 },
    // 0 不補、1 一般補齊、2 增強補齊（舊的勾選 true／false 也看得懂：1／0）
    { id: "fill", kind: "choice", options: ["auto.p.fill.none", ...FILL_OPTS], label: "auto.p.fill", hint: "auto.p.fill.hint", min: 0, max: 2, def: 1 },
    boostParam,
    // 聯想實驗（在進階設定頁，預設不勾；不勾時和原本完全一樣）
    { id: "xBranch", kind: "bool", label: "auto.p.xBranch", hint: "auto.p.xBranch.hint", min: 0, max: 1, def: 0, advanced: true },
    { id: "xFar", kind: "bool", label: "auto.p.xFar", hint: "auto.p.xFar.hint", min: 0, max: 1, def: 0, advanced: true },
    { id: "xDiverge", kind: "bool", label: "auto.p.xDiverge", hint: "auto.p.xDiverge.hint", min: 0, max: 1, def: 0, advanced: true },
  ],
  check: (h) => (h.rows().some(expandable) ? null : { key: "auto.f.evolve.none" }),
  async run(ctx, p) {
    const { hooks, result } = ctx;
    const angles = p.angles ? evolveAngles() : [];
    // 聯想實驗：用不了的（服務不支援、沒有嵌入模型）在報告寫明後關掉
    let xBranch = !!p.xBranch;
    let xFar = !!p.xFar;
    const xDiverge = !!p.xDiverge;
    const canEmbed = !!hooks.embed && !!hooks.canEmbed?.();
    if (xFar && !canEmbed) {
      xFar = false;
      result.lines.push(t("auto.x.far.noModel"));
    }
    /** 節點 id → 向量（遠親聯想、發散的收斂用） */
    const vecOf = new Map<string, ArrayLike<number>>();
    const embedRows = async (rows: OverviewRow[]) => {
      const need = rows.filter((r) => !vecOf.has(r.id));
      if (!need.length || !hooks.embed) return;
      const vecs = await hooks.embed(need.map((r) => ({ id: r.id, label: r.label, title: r.title, body: r.body ?? "" })));
      vecs?.forEach((v, i) => vecOf.set(need[i].id, v));
    };
    let frontier = hooks
      .rows()
      .filter(expandable)
      .sort((a, b) => b.deg - a.deg)
      .map((r) => r.id);
    for (let round = 1; round <= p.rounds; round++) {
      if (ctx.stopped() || !frontier.length || result.added.length >= p.maxNew) break;
      const angle = angles.length ? angles[(round - 1) % angles.length] : undefined;
      const tag = t("auto.ev.tag", { r: round, n: p.rounds });
      const added: string[] = [];
      let links = 0;
      let expanded = 0;
      let done = 0;
      const left = () => p.maxNew - result.added.length - added.length;
      // 這一輪各實驗的貢獻（報告用）
      const xs = { branchAt: 0, branchNodes: [] as string[], farPairs: 0, farLinks: 0, ideas: 0, ideasKept: 0, ideasUsed: [] as string[] };
      if ((xFar || (xDiverge && canEmbed)) && !ctx.stopped()) {
        try {
          ctx.progress(0, frontier.length, `${tag} · ${t("auto.x.embedding")}`);
          await embedRows(hooks.rows().filter(expandable));
        } catch (e) {
          if (xFar) result.lines.push(t("auto.x.far.fail", { err: (e as Error).message }));
          xFar = false;
        }
      }
      // 線上服務可以同時展開好幾個節點；AI 的回答回來後，加到圖上的部分一個一個做（數量上限才算得準）
      const apply = serial();
      /** 把一段回覆裡的 @節點／@連結 加到圖上（最多 max 個新節點）；回傳新節點與建立的連結 */
      const addFrom = async (out: string, max: number, row: OverviewRow) => {
        const made = new Map<string, string>();
        const pairs: [string, string][] = [];
        const titles = new Map<string, string>();
        if (max <= 0) return { made, pairs, titles };
        // 用最新的節點清單：同時展開的其他節點剛長出的同名概念會連過去，不會重複建立
        const now = hooks.rows();
        const parser = new GraphStreamParser({ nodes: now.map((r) => ({ id: r.id, type: r.type, seq: r.seq, title: r.title })), linked: hooks.linked });
        const evs = [...parser.feed(out + "\n"), ...parser.end()];
        for (const e of evs) {
          if (e.type !== "node" || made.size >= max) continue;
          const id = await hooks.addNode(e.node.title, e.node.body, row.id);
          if (id) {
            made.set(e.node.key, id);
            titles.set(id, e.node.title);
          }
        }
        const idOf = (r: Ref) => (r.kind === "node" ? r.id : made.get(r.key));
        const tied = new Set<string>();
        for (const e of evs) {
          if (e.type !== "link") continue;
          const a = idOf(e.link.a);
          const b = idOf(e.link.b);
          if (!a || !b || !(await hooks.addLink(a, b, e.link.why))) continue;
          links++;
          pairs.push([a, b]);
          tied.add(a).add(b);
        }
        // 沒有連到任何地方的新節點：連到展開它的節點，不讓它孤零零的
        for (const id of made.values()) if (!tied.has(id) && (await hooks.addLink(id, row.id, ""))) links++;
        added.push(...made.values());
        return { made, pairs, titles };
      };
      await pool(
        frontier,
        ctx.parallel ?? 1,
        async (fid) => {
          const rows = hooks.rows();
          const row = rows.find((r) => r.id === fid);
          try {
            if (!row || left() <= 0) return;
            ctx.progress(done, frontier.length, `${tag} · ${row.title || row.label}`);
            const existing = rows.map((r) => ({ label: r.label, title: r.title }));
            const hints: EvolveHints = {};
            // ② 遠親聯想
            let far: OverviewRow[] = [];
            const self = vecOf.get(row.id);
            if (xFar && self) {
              const others = rows.filter((r) => r.id !== row.id && expandable(r) && vecOf.has(r.id)).map((r) => ({ id: r.id, vec: vecOf.get(r.id)!, row: r }));
              far = pickFar(self, others, (id) => hooks.linked(row.id, id)).map((x) => x.row);
              if (far.length) hints.far = far.map((r) => ({ label: r.label, title: r.title }));
            }
            // ③ 發散再收斂
            let ideas: string[] = [];
            if (xDiverge) {
              try {
                const all = parseIdeas(await chatJson(buildIdeasPrompt(row, IDEAS), { requestId: ctx.request(), feature: "evolve", temperature: 1 }), IDEAS);
                let vecs: { ideas: ArrayLike<number>[]; existing: ArrayLike<number>[] } | undefined;
                if (canEmbed && hooks.embed && all.length) {
                  const iv = await hooks.embed(all.map((s, i) => ({ id: `idea${i}`, label: "", title: s, body: "" })));
                  const ex = rows.map((r) => vecOf.get(r.id)).filter((v): v is ArrayLike<number> => !!v);
                  if (iv) vecs = { ideas: iv, existing: ex };
                }
                ideas = pickIdeas(all, Math.max(2, p.perNode * 2), rows.map((r) => r.title), vecs);
                xs.ideas += all.length;
                xs.ideasKept += ideas.length;
                if (ideas.length) hints.ideas = ideas;
              } catch (e) {
                if (isAborted(e)) throw e;
                result.failed++;
              }
            }
            const prompt = buildEvolvePrompt(row, existing, Math.min(p.perNode, left()), angle, hints);
            // ① 猶豫處分岔：主要的展開順便拿候選字的機率
            let out: string;
            let starts: string[] = [];
            if (xBranch) {
              const r = await chatLogprobs(prompt, { requestId: ctx.request(), feature: "evolve", top: 5 });
              out = r.text;
              if (!r.tokens) {
                if (xBranch) result.lines.push(t("auto.x.branch.unsupported"));
                xBranch = false;
              } else starts = branchStarts(r.tokens, BRANCH_MAX);
            } else out = await chatStream(prompt, () => {}, { requestId: ctx.request(), feature: "evolve" });
            if (ctx.stopped()) return;
            const extra = starts.length ? await chatStream(buildEvolvePrompt(row, existing, starts.length, angle, { branch: starts }), () => {}, { requestId: ctx.request(), feature: "evolve" }) : "";
            if (ctx.stopped()) return;
            await apply(async () => {
              const main = await addFrom(out, Math.min(p.perNode, left()), row);
              if (far.length) {
                xs.farPairs += far.length;
                const farIds = new Set(far.map((r) => r.id));
                xs.farLinks += main.pairs.filter(([a, b]) => farIds.has(a) || farIds.has(b)).length;
              }
              if (ideas.length) for (const title of main.titles?.values() ?? []) if (usesIdea(title, ideas)) xs.ideasUsed.push(title);
              if (extra) {
                xs.branchAt++;
                const br = await addFrom(extra, Math.min(starts.length, left()), row);
                xs.branchNodes.push(...(br.titles?.values() ?? []));
              }
              expanded++;
            });
          } catch (e) {
            if (!isAborted(e)) result.failed++;
          } finally {
            ctx.progress(++done, frontier.length, `${tag} · ${row?.title || row?.label || ""}`);
          }
        },
        () => ctx.stopped() || left() <= 0,
      );
      result.added.push(...added);
      result.links += links;
      let filled = 0;
      if (p.fill && added.length && !ctx.stopped()) {
        const fresh = new Set(added);
        filled = await fillBodies(ctx, hooks.rows().filter((r) => fresh.has(r.id) && isShortAi(r)), `${tag} · ${t("auto.ev.filling")} · `, p.fill === 2 ? p.boost : 0);
      }
      result.lines.push(t("auto.ev.line", { r: round, x: expanded, a: added.length, l: links, f: filled }) + (angle ? t("auto.ev.angle", { angle }) : ""));
      const ex = (list: string[]) => (list.length ? t("auto.x.list", { list: list.slice(0, 6).join(t("common.listSep")) + (list.length > 6 ? "…" : "") }) : "");
      if (xBranch) result.lines.push(t("auto.x.branch.line", { a: xs.branchAt, n: xs.branchNodes.length }) + ex(xs.branchNodes));
      if (xFar) result.lines.push(t("auto.x.far.line", { p: xs.farPairs, n: xs.farLinks }));
      if (xDiverge) result.lines.push(t("auto.x.div.line", { i: xs.ideas, k: xs.ideasKept, n: xs.ideasUsed.length }) + ex(xs.ideasUsed));
      if (!added.length && !ctx.stopped()) {
        result.lines.push(t("auto.ev.saturated"));
        break;
      }
      frontier = added;
    }
    if (result.added.length >= p.maxNew) result.lines.push(t("auto.ev.cap", { n: p.maxNew }));
  },
};

/** 「發現」節點的標題開頭（線索推理建立的節點；不再拿它們當候選） */
export const CLUE_MARK = "🔍";

/**
 * 線索推理：找出圖上隱藏的關係。
 * 1. 排重要度（連結多、下游多、橋；可以再請 AI 先看過一次挑出核心筆記）
 * 2. 從重要的節點出發，用圖演算法找「還沒連起來、但可能有關」的節點對（共同鄰居、相隔幾步、不同群、用字相近）
 * 3. 特製版的建議連結逐對判斷
 * 4. 成立、信心夠的之中挑信心最高的幾個（最多建立幾個），建立「🔍 發現」節點放在兩者中間、連到兩端，內文寫發現與理由
 * AI 的推理不保證正確，內文與報告都會註明。
 */
const clueFlow: Flow = {
  id: "clue",
  icon: CLUE_MARK,
  label: "auto.f.clue",
  desc: "auto.f.clue.desc",
  params: [
    { id: "pairs", label: "auto.p.pairs", hint: "auto.p.pairs.hint", min: 5, max: 100, def: 20 },
    { id: "starts", label: "auto.p.starts", hint: "auto.p.starts.hint", min: 3, max: 50, def: 10 },
    { id: "hops", label: "auto.p.hops", hint: "auto.p.hops.hint", min: 2, max: 5, def: 3 },
    { id: "maxFind", label: "auto.p.maxFind", hint: "auto.p.maxFind.hint", min: 1, max: 30, def: 8 },
    { id: "minConf", label: "auto.p.minConf", hint: "auto.p.minConf.hint", min: 30, max: 95, def: 70 },
    { id: "review", kind: "bool", label: "auto.p.review", hint: "auto.p.review.hint", min: 0, max: 1, def: 1 },
    { id: "activeOnly", kind: "bool", label: "auto.p.activeOnly", hint: "auto.p.activeOnly.hint", min: 0, max: 1, def: 0 },
  ],
  check: (h) => (h.rows().filter((r) => expandable(r) && !r.title.startsWith(CLUE_MARK)).length >= 3 ? null : { key: "auto.f.clue.few" }),
  async run(ctx, p) {
    const { hooks, result } = ctx;
    const chains: NonNullable<RunResult["chains"]> = (result.chains ??= []);
    const rows = hooks.rows().filter((r) => expandable(r) && !r.title.startsWith(CLUE_MARK));
    const byId = new Map(rows.map((r) => [r.id, r]));
    const all = hooks.links();
    const links = all.filter(([a, b]) => byId.has(a) && byId.has(b));
    const ids = rows.map((r) => r.id);
    const weight = importance(ids, links);
    const ranked = [...ids].sort((a, b) => (weight.get(b) ?? 0) - (weight.get(a) ?? 0));

    // 1. 從哪些節點出發
    let starts: string[];
    if (p.activeOnly) {
      starts = rows.filter((r) => r.active).map((r) => r.id);
      if (!starts.length) return void result.lines.push(t("auto.cl.noActive"));
    } else {
      starts = ranked.slice(0, p.starts);
      if (p.review && !ctx.stopped()) {
        ctx.progress(0, 0, t("auto.cl.reviewing"));
        try {
          const byLabel = new Map(rows.map((r) => [r.label, r.id]));
          const order = ranked.map((id) => byId.get(id)!);
          const picked = parseReview(await chatJson(buildReviewPrompt(order, p.starts), { requestId: ctx.request(), feature: "clue" }), new Set(byLabel.keys())).map((l) => byLabel.get(l)!);
          // AI 挑的排前面，不足的用重要度補
          starts = [...new Set([...picked, ...ranked])].slice(0, p.starts);
        } catch (e) {
          if (isAborted(e)) return;
          result.failed++;
        }
      }
    }
    result.lines.push(t("auto.cl.starts", { n: starts.length, list: starts.slice(0, 6).map((id) => byId.get(id)!.title).join(t("common.listSep")) + (starts.length > 6 ? "…" : "") }));

    // 2. 候選（已經有「發現」節點連著兩端的不再判斷）
    const found = new Set<string>();
    const neighbors = new Map<string, string[]>();
    for (const [a, b] of all) {
      (neighbors.get(a) ?? neighbors.set(a, []).get(a)!).push(b);
      (neighbors.get(b) ?? neighbors.set(b, []).get(b)!).push(a);
    }
    for (const r of hooks.rows())
      if (r.title.startsWith(CLUE_MARK)) {
        const ns = (neighbors.get(r.id) ?? []).sort();
        for (let i = 0; i < ns.length; i++) for (let j = i + 1; j < ns.length; j++) found.add(`${ns[i]}|${ns[j]}`);
      }
    const cands = candidates(rows, links, { from: starts, maxHops: p.hops, limit: p.pairs, weight, skip: (a, b) => found.has([a, b].sort().join("|")) });
    if (!cands.length) return void result.lines.push(t("auto.cl.noCands"));

    // 3. 逐對判斷（先全部判斷完，再挑信心最高的建立：本機模型容易每一對都說有關，只看門檻會建出一大堆）
    let weak = 0;
    let obvious = 0;
    let judged = 0;
    const hits: { a: string; b: string; v: ReturnType<typeof parseVerdict>; path: string[] | null; order: number }[] = [];
    // 線上服務可以同時判斷好幾對；order 記原本的順序，同分時照候選分數排
    let done = 0;
    await pool(
      cands,
      ctx.parallel ?? 1,
      async (c, i) => {
        const A = byId.get(c.a)!;
        const B = byId.get(c.b)!;
        ctx.progress(done, cands.length, `${A.title || A.label} ↔ ${B.title || B.label}`);
        const path = shortestPath(ids, links, c.a, c.b);
        try {
          const prompt = buildJudgePrompt(A, B, { common: c.common.map((id) => byId.get(id)!.title), path: path && path.map((id) => byId.get(id)!.title) });
          const v = parseVerdict(await chatJson(prompt, { requestId: ctx.request(), feature: "clue" }));
          judged++;
          if (v.obvious) obvious++;
          if (!v.related) return;
          if (v.confidence * 100 < p.minConf) weak++;
          else hits.push({ a: c.a, b: c.b, v, path, order: i });
        } catch (e) {
          if (!isAborted(e)) result.failed++;
        } finally {
          ctx.progress(++done, cands.length, `${A.title || A.label} ↔ ${B.title || B.label}`);
        }
      },
      ctx.stopped,
    );
    // 4. 信心最高的建立「🔍 發現」節點（同分時候選分數高的先）
    hits.sort((x, y) => y.v.confidence - x.v.confidence || x.order - y.order);
    const keep = hits.slice(0, p.maxFind);
    for (const { a, b, v, path } of keep) {
      const A = byId.get(a)!;
      const B = byId.get(b)!;
      const pct = Math.round(v.confidence * 100);
      const body =
        v.finding +
        "\n\n" +
        t("auto.cl.body", { a: `${A.label} ${A.title}`, b: `${B.label} ${B.title}`, why: v.why || "—", pct }) +
        (path && path.length > 2 ? "\n" + t("auto.cl.bodyPath", { path: path.map((id) => byId.get(id)!.title).join(" → ") }) : "");
      const d = await hooks.addNode(`${CLUE_MARK} ${v.title}`, body, [a, b], v.confidence);
      if (!d) continue;
      for (const end of [a, b]) if (await hooks.addLink(d, end, v.why)) result.links++;
      result.added.push(d);
      chains.push({ label: t("auto.cl.chain", { title: v.title, a: A.title, b: B.title, pct }), ids: [a, d, b], why: [v.why, v.why] });
    }
    result.lines.push(t("auto.cl.sum", { n: judged, yes: hits.length, made: keep.length, weak, obvious }));
    result.lines.push(t("auto.cl.warn"));
  },
};

export const FLOWS: Flow[] = [evolveFlow, clueFlow, fillFlow];

export const flowById = (id: string) => FLOWS.find((f) => f.id === id);

/** 參數限制在範圍內（輸入框可能被填成任何東西） */
export function clampParams(f: Flow, raw: Record<string, unknown>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of f.params) {
    if (p.kind === "bool") {
      const r = raw[p.id];
      out[p.id] = r === undefined ? p.def : r === true || r === 1 || r === "1" || r === "on" ? 1 : 0;
      continue;
    }
    const v = Math.round(Number(raw[p.id]));
    out[p.id] = Number.isFinite(v) ? Math.min(p.max, Math.max(p.min, v)) : p.def;
  }
  return out;
}

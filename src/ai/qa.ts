/**
 * 附出處的問答：根據目前分頁的筆記回答問題，並回傳用到的節點與推論路徑（在圖上亮出來）。
 * 問答紀錄不儲存（規格）。
 */
import { isSealedNode, type Node, type Relation } from "../data/types";
import type { ChatMessage } from "./client";
import { pt } from "./prompts";
import { citeRe, idsIn, labelIndex, labelOf, labelRe, multiCiteRe, nodeLabel, toLabel } from "../core/node-label";

export interface QaNode {
  node: Node;
  /** 這個節點的出處文字，例如「年報.pdf p.3」 */
  cites: string[];
  /**
   * 聚焦模式下和激活節點的距離：0 = 激活節點（完整內文）、1 = 直接相連（前 300 字）、2 = 隔一層（前 150 字）。
   * 沒有時表示一般模式（整個分頁）。
   */
  depth?: 0 | 1 | 2;
}

/** 各距離給模型看的內文長度 */
const BODY_LIMIT = { none: 400, 0: 1200, 1: 300, 2: 150 } as const;

export interface QaAnswer {
  answer: string;
  /** 回答用到的節點 id */
  used: string[];
  /** 推論路徑（節點 id，依推論順序） */
  path: string[];
  /** 路徑每一步的理由：why[i] 說明為什麼從 path[i-1] 走到 path[i]（why[0] 是起點和問題的關係） */
  why: string[];
  confidence: number | null;
}

export const ALL_IF_AT_MOST = 40;
const TOP = 12;
const MAX_CONTEXT = 30;

const label = nodeLabel;

/** 把文字拆成比對用的片段：中文取相鄰兩字，英數取整個詞（至少 2 個字元）。 */
export function grams(text: string): Set<string> {
  const out = new Set<string>();
  const t = text.toLowerCase();
  for (const w of t.match(/[a-z0-9][a-z0-9.+#-]+/g) ?? []) out.add(w);
  for (const run of t.match(/[㐀-鿿豈-﫿]+/g) ?? []) {
    if (run.length === 1) out.add(run);
    for (let i = 0; i + 1 < run.length; i++) out.add(run.slice(i, i + 2));
  }
  return out;
}

/**
 * 內文裡出現幾個問題的片段（和 grams(body) 與問題取交集的數量相同）。
 * 反過來拿問題的片段去內文找，不用把整篇內文拆成片段：對話節點的內文可能有幾十萬字，
 * 上千個這種節點時，拆片段每打一個字就要好幾秒。
 */
export function bodyMatcher(q: Set<string>): (body: string) => number {
  const cjk: string[] = [];
  const words: RegExp[] = [];
  for (const g of q) {
    if (/^[a-z0-9]/.test(g)) words.push(new RegExp(`(^|[^a-z0-9.+#-])${g.replace(/[.+#-]/g, "\\$&")}(?![a-z0-9.+#-])`, "i"));
    else if (g.length === 1) words.push(new RegExp(`(^|[^㐀-鿿豈-﫿])${g}(?![㐀-鿿豈-﫿])`));
    else cjk.push(g);
  }
  return (body) => {
    if (!body) return 0;
    let s = 0;
    for (const g of cjk) if (body.includes(g)) s++;
    for (const r of words) if (r.test(body)) s++;
    return s;
  };
}

/**
 * 挑出要給模型看的節點：分頁不大時全部；否則依問題相關度取前 12 個，
 * 再補上前 5 名的相鄰節點（最多 30 個）。完全比對不到時改用連結最多的節點。
 */
export function retrieve(question: string, nodes: Node[], relations: Relation[]): Node[] {
  if (nodes.length <= ALL_IF_AT_MOST) return nodes;
  const q = grams(question);
  const deg = new Map<string, number>();
  for (const r of relations) {
    deg.set(r.from_id, (deg.get(r.from_id) ?? 0) + 1);
    deg.set(r.to_id, (deg.get(r.to_id) ?? 0) + 1);
  }
  const inBody = bodyMatcher(q);
  const score = (n: Node) => {
    let s = 0;
    for (const g of grams(n.title)) if (q.has(g)) s += 3;
    return s + inBody(n.body);
  };
  const scored = nodes.map((n) => ({ n, s: score(n) })).sort((a, b) => b.s - a.s || (deg.get(b.n.id) ?? 0) - (deg.get(a.n.id) ?? 0));
  if (!scored[0] || scored[0].s === 0) {
    return nodes.slice().sort((a, b) => (deg.get(b.id) ?? 0) - (deg.get(a.id) ?? 0)).slice(0, MAX_CONTEXT);
  }
  const picked = new Set(scored.filter((x) => x.s > 0).slice(0, TOP).map((x) => x.n.id));
  for (const { n } of scored.slice(0, 5)) {
    for (const r of relations) {
      if (picked.size >= MAX_CONTEXT) break;
      if (r.from_id === n.id) picked.add(r.to_id);
      else if (r.to_id === n.id) picked.add(r.from_id);
    }
  }
  return nodes.filter((n) => picked.has(n.id));
}


/** kb：個人知識庫的段落（kbPromptBlock 產生；沒有時是空字串） */
export function buildQaPrompt(question: string, ctx: QaNode[], relations: Relation[], kb = ""): ChatMessage[] {
  const inCtx = new Map(ctx.map((c) => [c.node.id, c.node]));
  const focused = ctx.some((c) => c.depth === 0);
  const notes = ctx
    .map((c) => {
      // 文件節點的內文是檔案的文字，給多一點
      const limit = isSealedNode(c.node) ? (c.depth === 0 ? 6000 : 1200) : BODY_LIMIT[c.depth ?? "none"];
      const body = c.node.body.replace(/\s+/g, " ").trim();
      const text = body.slice(0, limit) + (body.length > limit ? "…" : "") || pt("p.noBody");
      const cites = !c.cites.length ? "" : pt("qa.cites", { list: c.cites.join(pt("p.listSep")) });
      return `${c.depth === 0 ? "★" : ""}${label(c.node)}｜${c.node.title}｜${text}${cites}`;
    })
    .join("\n");
  const links = relations
    .filter((r) => inCtx.has(r.from_id) && inCtx.has(r.to_id))
    .map((r) => `${label(inCtx.get(r.from_id)!)} — ${label(inCtx.get(r.to_id)!)}${r.note ? `（${r.note}）` : ""}`)
    .join("\n");
  const user =
    pt("qa.question", { q: question, notes }) +
    (links ? pt("qa.links", { links }) : "") +
    (focused ? pt("qa.focused") : "") +
    kb +
    pt("qa.json");
  return [
    { role: "system", content: pt("qa.system") },
    { role: "user", content: user },
  ];
}

/** 模型有時把引用寫在一起：[N-09, C-02] → [N-09][C-02] */
export function splitCites(text: string): string {
  return text.replace(multiCiteRe(), (m) => [...m.matchAll(labelRe())].map((x) => `[${labelOf(x[1], x[2])}]`).join(""));
}

/** 解析回答：編號對應回節點 id（只接受給模型看過的節點），去重並保持順序。 */
export function parseAnswer(out: unknown, ctx: Node[]): QaAnswer {
  const index = labelIndex(ctx);
  const toId = (x: unknown) => {
    const l = toLabel(x);
    return l ? index.get(l) : undefined;
  };
  const ids = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).map(toId).filter((x): x is string => !!x))];
  const o = (out ?? {}) as Record<string, unknown>;
  const answer = splitCites(String(o.answer ?? "").trim());
  // path 可能是編號字串，也可能是 {id, why}
  const steps: { id: string; why: string }[] = [];
  for (const s of Array.isArray(o.path) ? o.path : []) {
    const obj = s && typeof s === "object" ? (s as Record<string, unknown>) : null;
    const id = toId(obj ? (obj.id ?? obj.node ?? obj.n) : s);
    if (!id || steps.some((x) => x.id === id)) continue;
    steps.push({ id, why: obj ? String(obj.why ?? obj.reason ?? "").trim().slice(0, 60) : "" });
  }
  const path = steps.slice(0, 8).map((x) => x.id);
  const why = steps.slice(0, 8).map((x) => x.why);
  // 答案裡出現的 [N-xx] 也算用到的節點
  const cited = idsIn(answer, index);
  const used = [...new Set([...ids(o.nodes), ...path, ...cited])];
  const c = typeof o.confidence === "number" && Number.isFinite(o.confidence) ? Math.min(1, Math.max(0, o.confidence)) : null;
  return { answer: answer || pt("qa.noAnswer"), used, path, why, confidence: c };
}

export interface CheckIssue {
  /** 有問題的句子（已去掉 [N-xx] 標記） */
  sentence: string;
  /** 句子裡的數字在引用的筆記中找不到 */
  missing: string[];
  /** 有數字但沒有標出處 */
  uncited: boolean;
  /** 句子和引用的筆記幾乎沒有共同的字詞 */
  weak: boolean;
}

const NUM = /\d[\d,]*(?:\.\d+)?\s*[%％]?/g;
const normNum = (s: string) => s.replace(/[\s,]/g, "").replace("％", "%");

/**
 * 檢查回答是否對得上引用的筆記（不需要 AI，純文字比對）：
 * 每句話裡的數字必須出現在該句引用的筆記（標題、內文、出處摘錄）中；有引用但字詞幾乎不重疊時標為可疑。
 * textOf：節點 id → 用來比對的文字；index：編號（N-05）→ 節點 id（labelIndex）。
 */
export function checkAnswer(answer: string, index: Map<string, string>, textOf: (id: string) => string): CheckIssue[] {
  // split 會把捕捉群組塞進結果，所以改成不捕捉的寫法
  const cite = citeRe().source.replace(/\((?!\?)/g, "(?:");
  const issues: CheckIssue[] = [];
  // 句子的引用標記可能在句號之後（「…增加。[N-03]」），所以標記跟著前一句
  const parts = answer.split(new RegExp(`(?<=[。！？!?\\n](?:\\s*${cite})*)(?!\\s*${cite})`, "i"));
  for (const raw of parts) {
    const ids = [...raw.matchAll(citeRe())].map((m) => index.get(labelOf(m[1], m[2]))).filter((x): x is string => !!x);
    const sentence = raw.replace(citeRe(), "").trim();
    if (sentence.length < 4) continue;
    const nums = [...new Set((sentence.match(NUM) ?? []).map(normNum))].filter((n) => n.includes("%") || n.length > 1); // 單一個數字多半是條列編號，略過
    if (!ids.length) {
      if (nums.length) issues.push({ sentence, missing: [], uncited: true, weak: false });
      continue;
    }
    const ref = ids.map(textOf).join("\n");
    const refNums = new Set((ref.match(NUM) ?? []).map(normNum));
    // 5% 和 5 視為相同；0.05 這種換算不處理
    const has = (n: string) => refNums.has(n) || refNums.has(n.replace("%", "")) || refNums.has(n + "%");
    const missing = nums.filter((n) => !has(n));
    const sg = grams(sentence);
    const rg = grams(ref);
    let common = 0;
    for (const g of sg) if (rg.has(g)) common++;
    const weak = sg.size >= 8 && common / sg.size < 0.15;
    if (missing.length || weak) issues.push({ sentence, missing, uncited: false, weak });
  }
  return issues;
}

export interface Scope {
  /** 依重要性排好的節點（激活的在前） */
  nodes: Node[];
  depth: Map<string, 0 | 1 | 2>;
  /** 因為超過上限而沒有放進來的相連節點數 */
  dropped: number;
}

/**
 * 聚焦模式的範圍：激活節點，加上 hops 層以內相連的節點。
 * 同一層依和問題的相關度、再依連結數排序；總數超過上限時先捨棄遠的、不相關的。激活節點一定保留。
 */
export function scopeContext(question: string, active: string[], nodes: Node[], relations: Relation[], hops: 0 | 1 | 2, max = MAX_CONTEXT): Scope {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const adj = new Map<string, string[]>();
  const link = (a: string, b: string) => {
    if (!adj.has(a)) adj.set(a, []);
    adj.get(a)!.push(b);
  };
  for (const r of relations) {
    link(r.from_id, r.to_id);
    link(r.to_id, r.from_id);
  }
  const q = grams(question);
  const score = (n: Node) => {
    let s = 0;
    for (const g of grams(n.title)) if (q.has(g)) s += 3;
    for (const g of grams(n.body)) if (q.has(g)) s += 1;
    return s;
  };
  const rank = (ids: string[]) =>
    ids
      .map((id) => byId.get(id)!)
      .sort((a, b) => score(b) - score(a) || (adj.get(b.id)?.length ?? 0) - (adj.get(a.id)?.length ?? 0) || a.seq - b.seq);

  const depth = new Map<string, 0 | 1 | 2>();
  const layers: Node[][] = [active.filter((id) => byId.has(id)).map((id) => byId.get(id)!)];
  for (const n of layers[0]) depth.set(n.id, 0);
  for (let d = 1 as 1 | 2; d <= hops; d++) {
    const next = new Set<string>();
    for (const n of layers[d - 1]) for (const m of adj.get(n.id) ?? []) if (!depth.has(m) && byId.has(m)) next.add(m);
    for (const id of next) depth.set(id, d);
    layers.push(rank([...next]));
  }
  const all = layers.flat();
  const keep = all.slice(0, Math.max(max, layers[0].length));
  for (const n of all.slice(keep.length)) depth.delete(n.id);
  return { nodes: keep, depth, dropped: all.length - keep.length };
}

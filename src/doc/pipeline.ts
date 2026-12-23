/**
 * 文件轉知識網的流程（沿用舊版旗艦版調好的步驟與提示詞）：
 * 切段 → 逐段抽出概念 → 用正規化標題合併重複 → 超過上限時請 AI 整併 → 請 AI 找出概念間的關聯。
 * 和舊版不同的是：每個概念的出處是結構化的頁碼範圍，不再只是內文裡的文字。
 * AI 呼叫由參數傳入（ask），方便測試，也確保只經過 src/ai/client.ts。
 */
import type { ChatMessage } from "../ai/client";
import { locLabel } from "../core/locator";
import { pool } from "../core/pool";
import { UserError } from "./errors";
import type { DocSource, Unit } from "./read";
import { t as tr } from "../i18n";
import { pt } from "../ai/prompts";
import { type ModeId, modeOf } from "./modes";

export interface Loc {
  loc_kind: "page" | "slide" | "sheet" | "message" | "none";
  loc_start: number | null;
  loc_end: number | null;
  /** 原文摘錄（已確認出現在文件中）；只有概念的出處才有 */
  quote?: string;
}

export interface Chunk {
  text: string;
  loc: Loc;
  label: string;
  /** 第幾段（決定概念節點的顏色） */
  sec: number;
}

export interface Concept {
  title: string;
  summary: string;
  /** 出現在哪些段落的位置 */
  locs: Loc[];
  count: number;
  order: number;
  sec: number;
}

export interface Analysis {
  title: string;
  summary: string;
  concepts: Concept[];
  /** 概念之間的關聯（a、b 是 concepts 的索引） */
  links: { a: number; b: number; reason: string }[];
  warns: string[];
}

export const LIMITS = { maxChars: 150_000, maxChunks: 30 };

const NONE: Loc = { loc_kind: "none", loc_start: null, loc_end: null };

function unitsLoc(units: Unit[]): Loc {
  const paged = units.filter((u) => u.loc_kind !== "none" && u.n != null);
  if (!paged.length) return { ...NONE };
  const ns = paged.map((u) => u.n!);
  const a = Math.min(...ns);
  const b = Math.max(...ns);
  return { loc_kind: paged[0].loc_kind, loc_start: a, loc_end: b > a ? b : null };
}

/**
 * 切段：每段約上下文長度的 45%（最少 1500、最多 14000 字），最多 30 段、15 萬字。
 * total 是分析的字數、all 是全文字數（都不算頁碼標記與段落間的空白），截斷時用來說明少分析了多少。
 */
export function makeChunks(units: Unit[], ctx: number): { chunks: Chunk[]; total: number; all: number; truncated: boolean; byParts: boolean; size: number } {
  const size = Math.max(1500, Math.min(14000, Math.floor(ctx * 0.45)));
  let total = 0;
  let all = 0;
  let truncated = false;
  /** 截斷是因為段數上限（上下文小、每段短），不是字數上限 */
  let byParts = false;
  const chunks: Chunk[] = [];
  /** 每段的字數（超過段數上限時扣掉丟掉的段） */
  const lens: number[] = [];
  const cur = { text: "", units: [] as Unit[], len: 0 };
  const flush = () => {
    if (cur.text.trim()) {
      chunks.push({ text: cur.text, loc: unitsLoc(cur.units), label: "", sec: chunks.length });
      lens.push(cur.len);
    }
    cur.text = "";
    cur.units = [];
    cur.len = 0;
  };
  for (const u of units) {
    const paras = u.text.split(/\n\s*\n|\n(?=[#\-•●■◆▶\d]+[.、\s])/);
    for (let pi = 0; pi < paras.length; pi++) {
      let t = paras[pi].trim();
      if (!t) continue;
      while (t.length > size) {
        paras.splice(pi + 1, 0, t.slice(size));
        t = t.slice(0, size);
      }
      all += t.length;
      if (truncated || total + t.length > LIMITS.maxChars) {
        truncated = true;
        continue;
      }
      total += t.length;
      if (cur.text && cur.text.length + t.length + 2 > size) flush();
      // 每一頁（或投影片）第一次出現在這一段時加上標記，讓模型回報概念出自哪一頁
      const mark = !cur.units.includes(u) && u.n != null && u.loc_kind !== "none" ? `${pageMark(u.loc_kind, u.n)}\n` : "";
      cur.text += (cur.text ? "\n\n" : "") + mark + t;
      cur.len += t.length;
      if (!cur.units.includes(u)) cur.units.push(u);
    }
  }
  flush();
  if (chunks.length > LIMITS.maxChunks) {
    total -= lens.slice(LIMITS.maxChunks).reduce((a, b) => a + b, 0);
    chunks.length = LIMITS.maxChunks;
    truncated = true;
    byParts = true;
  }
  chunks.forEach((c, i) => (c.label = locLabel({ ...c.loc, loc_anchor: null }) || tr("doc.part", { n: i + 1 })));
  return { chunks, total, all, truncated, byParts, size };
}

/** 截斷時的說明：分析了百分之幾、分析到哪裡、後面還有多少字沒分析 */
export function truncatedNote(mc: { chunks: Chunk[]; total: number; all: number; byParts: boolean; size: number }): string {
  const last = mc.chunks[mc.chunks.length - 1];
  const end = last?.loc.loc_end ?? last?.loc.loc_start;
  return tr(end != null && last.loc.loc_kind !== "none" ? "doc.p.truncated.at" : "doc.p.truncated", {
    pct: Math.min(99, Math.floor((mc.total / Math.max(1, mc.all)) * 100)),
    done: mc.total.toLocaleString(),
    rest: (mc.all - mc.total).toLocaleString(),
    at: end != null ? locLabel({ loc_kind: last.loc.loc_kind, loc_start: end, loc_end: null, loc_anchor: null }) : "",
    why: mc.byParts ? tr("doc.p.truncated.parts", { size: mc.size.toLocaleString() }) : tr("doc.p.truncated.chars"),
  }) + (mc.byParts ? tr("doc.p.truncated.ctx") : "");
}

/** 頁碼標記：〔p.3〕、〔投影片 3〕、〔工作表 3〕；對話的訊息是〔#3〕 */
export function pageMark(kind: MarkKind, n: number): string {
  return kind === "page" ? `〔p.${n}〕` : kind === "slide" ? `〔投影片 ${n}〕` : kind === "sheet" ? `〔工作表 ${n}〕` : `〔#${n}〕`;
}

export type MarkKind = "page" | "slide" | "sheet" | "message";
/** 標記的寫法 → 位置種類 */
const MARK_KIND: Record<string, MarkKind> = { "p.": "page", 投影片: "slide", 工作表: "sheet", "#": "message" };
const MARK_RE = () => /〔(p\.|投影片|工作表|#)\s*(\d+)〕/g;

/**
 * 模型回報的頁碼 → 出處位置。只接受落在這一段範圍內的頁碼；
 * 連續的頁合成一個範圍（3、4、5 → p.3–5）。沒有合理的頁碼時回傳整段的範圍。
 */
export function pagesToLocs(pages: unknown, chunk: Loc): Loc[] {
  if (chunk.loc_kind === "none" || chunk.loc_start == null) return [chunk];
  const lo = chunk.loc_start;
  const hi = chunk.loc_end ?? lo;
  const ns = [...new Set((Array.isArray(pages) ? pages : [pages]).map((p) => parseInt(String(p).replace(/[^\d]/g, ""), 10)))]
    .filter((n) => n >= lo && n <= hi)
    .sort((a, b) => a - b);
  if (!ns.length) return [chunk];
  const out: Loc[] = [];
  let a = ns[0];
  let b = ns[0];
  for (const n of ns.slice(1).concat(NaN)) {
    if (n === b + 1) b = n;
    else {
      out.push({ loc_kind: chunk.loc_kind, loc_start: a, loc_end: b > a ? b : null });
      a = b = n;
    }
  }
  return out;
}

export function normKey(s: string): string {
  return String(s ?? "").toLowerCase().replace(/[\s·・\-_:：,，.。「」『』()（）[\]【】]/g, "");
}

/** 提示詞輸出格式裡的佔位字（小模型偶爾照抄成節點名稱，例如「標題」）。只放格式範例裡真的出現的字，一般的名稱（例如「新概念」）不擋 */
const PLACEHOLDERS = new Set(
  ["標題", "名稱", "概念名稱", "新節點", "甲", "乙", "無標題", "title", "name", "newnode", "a", "b", "untitled", "…", "..."].map(normKey),
);
export const isPlaceholderTitle = (s: string): boolean => PLACEHOLDERS.has(normKey(s));

/** 比對用的正規化：NFKC（全形數字、相容字元）並去掉空白與引號。 */
const squash = (s: string) => s.normalize("NFKC").replace(/[\s「」『』“”"'‘’]/g, "");

/**
 * 確認模型給的摘錄真的出現在這段內文裡（避免捏造的引文），並依摘錄前面最近的頁碼標記找出所在的頁。
 * 找不到時回傳 null；找到但沒有頁碼標記時 kind、page 為 null。
 */
export function locateQuote(text: string, quote: string): { quote: string; kind: MarkKind | null; page: number | null } | null {
  const q = squash(quote).replace(/^[，。、；：,.;:…]+|[，。、；：,.;:…]+$/g, "");
  if (q.length < 6) return null;
  const t = squash(text);
  const at = t.indexOf(q);
  if (at < 0) return null;
  const marks = [...t.slice(0, at).matchAll(MARK_RE())];
  const m = marks[marks.length - 1];
  return { quote: quote.trim().slice(0, 160), kind: m ? MARK_KIND[m[1]] : null, page: m ? parseInt(m[2], 10) : null };
}

const sameLoc = (a: Loc, b: Loc) => a.loc_kind === b.loc_kind && a.loc_start === b.loc_start && a.loc_end === b.loc_end;

/** 標題正規化後相同的概念合併：摘要取最長的（太短時接上第二長的），出處全部保留。 */
export function mergeConcepts(raw: { title: string; summary: string; loc: Loc; sec: number }[]): Concept[] {
  const map = new Map<string, Concept & { summaries: string[] }>();
  const list: (Concept & { summaries: string[] })[] = [];
  for (const c of raw) {
    const k = normKey(c.title);
    if (!k || isPlaceholderTitle(c.title)) continue;
    let m = map.get(k);
    if (!m) {
      m = { title: c.title.trim(), summary: "", summaries: [], locs: [], count: 0, order: list.length, sec: c.sec };
      map.set(k, m);
      list.push(m);
    }
    m.count++;
    if (c.summary && !m.summaries.includes(c.summary)) m.summaries.push(c.summary);
    const same = m.locs.find((l) => sameLoc(l, c.loc));
    if (!same) m.locs.push(c.loc);
    else if (!same.quote && c.loc.quote) same.quote = c.loc.quote;
  }
  return list.map(({ summaries, ...m }) => {
    const s = summaries.slice().sort((a, b) => b.length - a.length);
    let sum = s[0] ?? "";
    if (s[1] && sum.length < 160) sum += "\n" + s[1];
    return { ...m, title: m.title.slice(0, 40), summary: sum.slice(0, 600) };
  });
}

// ---- 提示詞（沿用舊版） ----


/** chat：內容是一段和 AI 的對話（對話搬家的整理），標記是訊息編號〔#N〕 */
/** picture：有文字的 PDF 裡以圖片為主的頁（可能是廣告、封面），提示詞多一段：廣告照抽但名稱標「（廣告）」，封面、目錄不抽 */
export function extractMessages(fname: string, i: number, n: number, label: string, k: number, text: string | null, images?: string[], chat = false, mode: ModeId = "concepts", picture = false, min = 2): ChatMessage[] {
  const paged = text != null && MARK_RE().test(text);
  // 自動整理檔案的其他拆解方式：換掉「要抽出什麼」的兩段
  const other = !chat && mode !== "concepts";
  const user =
    (other ? pt(`doc.mode.${mode}.head` as const, { file: fname, i, n, label, k, min }) : pt(chat ? "doc.extract.headChat" : "doc.extract.head", { file: fname, i, n, label, k, min })) +
    (other ? pt(`doc.mode.${mode}.fields` as const) : pt("doc.extract.fields")) +
    pt("doc.extract.lang") +
    (paged ? pt(chat ? "doc.extract.msgs" : "doc.extract.pages") : "") +
    (text != null ? pt("doc.extract.quote") : "") +
    pt(text == null ? "doc.extract.fmtImages" : paged ? "doc.extract.fmtPaged" : "doc.extract.fmtText") +
    (text != null ? pt("doc.extract.content", { text }) : pt("doc.extract.images")) +
    (picture ? pt("doc.extract.picture") : "");
  return [
    { role: "system", content: pt("doc.system") },
    { role: "user", content: user, images },
  ];
}

export function parseExtract(out: unknown): { title: string; summary: string; pages?: unknown; quote: string }[] {
  const o = (out ?? {}) as Record<string, unknown>;
  const arr = (o.concepts ?? o.nodes ?? o.items ?? []) as Record<string, unknown>[];
  if (!Array.isArray(arr)) return [];
  return arr
    .map((c) => ({ title: String(c?.title ?? c?.name ?? "").trim(), summary: String(c?.summary ?? c?.description ?? "").trim(), pages: c?.pages ?? c?.page, quote: String(c?.quote ?? "").trim() }))
    .filter((c) => c.title);
}

export function consolidateMessages(items: Concept[], max: number): ChatMessage[] {
  const user =
    pt("doc.cons.head", { n: items.length, max }) +
    pt("doc.cons.fmt") +
    items.map((c, i) => pt("doc.cons.item", { i: i + 1, title: c.title, summary: c.summary.replace(/\s+/g, " ").slice(0, 60), count: c.count })).join("\n");
  return [
    { role: "system", content: pt("doc.system") },
    { role: "user", content: user },
  ];
}

/** 兩個名稱像不像：正規化後相鄰兩字的重疊比例（太短的名稱改比單字）；0 表示完全沒有共同的字 */
export function titleSim(a: string, b: string): number {
  const [ka, kb] = [normKey(a), normKey(b)];
  const short = ka.length < 2 || kb.length < 2;
  const grams = (k: string) => (short ? [...k] : Array.from({ length: k.length - 1 }, (_, i) => k.slice(i, i + 2)));
  const x = grams(ka);
  const y = new Set(grams(kb));
  if (!x.length || !y.size) return 0;
  return (2 * x.filter((g) => y.has(g)).length) / (x.length + y.size);
}

/**
 * 套用整併結果。合併後不到 4 個（或全部都不合法）時丟出錯誤，由呼叫端改用出現次數挑選。
 * 模型有時把不同的事歸成一類、取分類名稱（例如「疫後消費變革」底下其實是某品牌的新聞）：
 * 名稱和每個成員都沒有共同的字時不合併，成員各自保留；有像的成員時，內文從最像名稱的那個開始，名稱和內容才對得上。
 */
export function applyConsolidate(out: unknown, items: Concept[], max: number): Concept[] {
  const o = (out ?? {}) as Record<string, unknown>;
  const keep = (o.keep ?? o.concepts ?? []) as Record<string, unknown>[];
  const used = new Set<number>();
  const res: Concept[] = [];
  for (const g of Array.isArray(keep) ? keep : []) {
    let ids = (Array.isArray(g.ids) ? g.ids : [g.id]).map((x) => parseInt(String(x), 10) - 1).filter((x) => items[x] && !used.has(x));
    if (!ids.length) continue;
    ids.forEach((x) => used.add(x));
    const title = String(g.title || "").trim();
    const sims = ids.map((x) => (title ? titleSim(title, items[x].title) : 1));
    if (ids.length > 1 && title && Math.max(...sims) === 0) {
      for (const x of ids) res.push({ ...items[x], locs: [...items[x].locs] });
      continue;
    }
    // 最像名稱的成員排第一（內文從它開始）
    const best = sims.indexOf(Math.max(...sims));
    ids = [ids[best], ...ids.filter((_, j) => j !== best)];
    const base = items[ids[0]];
    const merged: Concept = { title: (title || base.title).slice(0, 40), summary: base.summary, locs: [...base.locs], count: 0, order: base.order, sec: base.sec };
    ids.forEach((x, j) => {
      const it = items[x];
      merged.count += it.count;
      if (j && merged.summary.length < 300 && it.summary) merged.summary += "\n" + it.summary;
      for (const l of it.locs) if (!merged.locs.some((m) => sameLoc(m, l))) merged.locs.push(l);
    });
    res.push(merged);
  }
  if (res.length < Math.min(4, items.length)) throw new Error("整併結果太少");
  return res.slice(0, max);
}

/** 整併失敗時的備案：依出現次數挑前 max 個，維持原本的順序。 */
export function topByCount(items: Concept[], max: number): Concept[] {
  return items
    .slice()
    .sort((a, b) => b.count - a.count || a.order - b.order)
    .slice(0, max)
    .sort((a, b) => a.order - b.order);
}

export function relateMessages(items: Concept[], fname: string, chat = false): ChatMessage[] {
  const user =
    pt(chat ? "doc.rel.headChat" : "doc.rel.head", { file: fname, n: items.length }) +
    pt(chat ? "doc.rel.tasksChat" : "doc.rel.tasks", { max: Math.round(items.length * 1.5) }) +
    pt("doc.rel.fmt") +
    items.map((c, i) => pt("doc.rel.item", { i: i + 1, title: c.title, summary: c.summary.replace(/\s+/g, " ").slice(0, 90) })).join("\n");
  return [
    { role: "system", content: pt("doc.system") },
    { role: "user", content: user },
  ];
}

export function parseRelate(out: unknown, n: number): { title: string; summary: string; links: Analysis["links"] } {
  const o = (out ?? {}) as Record<string, unknown>;
  const seen = new Set<string>();
  const links: Analysis["links"] = [];
  for (const l of (Array.isArray(o.links) ? o.links : []) as Record<string, unknown>[]) {
    const a = parseInt(String(l?.a), 10) - 1;
    const b = parseInt(String(l?.b), 10) - 1;
    if (!(a >= 0 && a < n && b >= 0 && b < n) || a === b) continue;
    const k = `${Math.min(a, b)}-${Math.max(a, b)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    links.push({ a, b, reason: String(l.reason ?? "").slice(0, 40) });
  }
  return { title: String(o.title ?? "").trim().slice(0, 30), summary: String(o.summary ?? "").trim(), links };
}

// ---- 主流程 ----

export interface AnalyzeOptions {
  fileName: string;
  /** 內容是一段對話（對話搬家的整理）：用對話的提示詞，位置是第幾則訊息 */
  chat?: boolean;
  maxNodes: number;
  ctx: number;
  /** 呼叫 AI（要求 JSON）；丟出的錯誤若是 UserError 會中止整個流程，其他錯誤會重試一次後略過該段 */
  ask(messages: ChatMessage[]): Promise<unknown>;
  step(text: string, progress: number): void;
  log(text: string, warn?: boolean): void;
  aborted(): boolean;
  /** 逐段抽概念時同時送出幾段（設定的併發；沒給時一次一段）。結果照段落順序合併，和一次一段相同 */
  parallel?: number;
  /** 拆解方式（自動整理檔案；沒給時是抽概念，見 modes.ts） */
  mode?: ModeId;
}

/** 每段最多請 AI 抽幾個概念：一般是 6；概念上限設得很高（42～100）時跟著放寬，短文件才長得出那麼多 */
export const perChunkMax = (maxNodes: number) => Math.max(6, Math.ceil(maxNodes / 5));

/**
 * 一段文字最多抽幾個、至少抽幾個。上限跟著這段的長度放寬（約每 600 字一個）：
 * 以前固定最多 6 個，上下文大、整份文件只切成一段時，設定要 24 個也只會問「2～6 個」；
 * 下限也跟著長度（約每 1500 字一個），小模型被問「2～N 個」時常常只給最少的那幾個。
 */
export function chunkK(len: number, maxNodes: number, parts: number): { k: number; min: number } {
  const k = Math.max(2, Math.min(Math.max(perChunkMax(maxNodes), Math.ceil(len / 600)), Math.ceil((maxNodes * 1.5) / parts)));
  return { k, min: Math.min(k, Math.max(2, Math.ceil(len / 1500))) };
}

async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof UserError) throw e;
    return fn();
  }
}

/** 分析已經讀好的文件。src 若是圖片，呼叫端要先確認模型支援視覺。 */
export async function analyze(src: DocSource, o: AnalyzeOptions): Promise<Analysis> {
  const warns: string[] = [];
  const check = () => {
    if (o.aborted()) throw new UserError(tr("doc.p.aborted"));
  };
  let jobs: { label: string; loc: Loc; sec: number; msgs: ChatMessage[]; text?: string }[];
  if (src.kind === "images") {
    o.log(tr("doc.p.vision", { n: src.images.length }));
    const k = Math.max(2, Math.min(perChunkMax(o.maxNodes), Math.ceil((o.maxNodes * 1.5) / src.images.length)));
    jobs = src.images.map((im, i) => {
      const loc: Loc = im.loc_kind === "page" ? { loc_kind: "page", loc_start: im.n, loc_end: null } : { ...NONE };
      const label = locLabel({ ...loc, loc_anchor: null }) || tr("doc.image");
      return { label, loc, sec: i, msgs: extractMessages(o.fileName, i + 1, src.images.length, label, k, null, [im.b64], false, o.mode) };
    });
  } else {
    const mc = makeChunks(src.units, o.ctx);
    if (!mc.chunks.length) throw new UserError(tr("doc.p.noText"), tr("doc.p.noText.tip"));
    if (mc.truncated) warns.push(truncatedNote(mc));
    o.log(tr("doc.p.size", { n: mc.total.toLocaleString(), c: mc.chunks.length }));
    // 以圖片為主的頁（withPictures 轉好的）：文字段之外，每頁再給看圖的模型看一次
    const pics = src.images ?? [];
    if (pics.length) o.log(tr("doc.p.pictures", { n: pics.length }));
    const n = mc.chunks.length + pics.length;
    jobs = mc.chunks.map((c, i) => {
      const { k, min } = chunkK(c.text.length, o.maxNodes, n);
      return { label: c.label, loc: c.loc, sec: c.sec, msgs: extractMessages(o.fileName, i + 1, n, c.label, k, c.text, undefined, o.chat, o.mode, false, min), text: c.text };
    });
    // 圖片頁的先後（時間線用）跟著包含那一頁的文字段；沒有的話排在它前面最近的一段
    const secOf = (p: number) => {
      const before = mc.chunks.filter((c) => c.loc.loc_start != null && c.loc.loc_start <= p);
      return before.length ? before[before.length - 1].sec : 0;
    };
    // 圖片頁一頁的內容不多：照原本的算法
    const k = Math.max(2, Math.min(perChunkMax(o.maxNodes), Math.ceil((o.maxNodes * 1.5) / n)));
    for (const [j, im] of pics.entries()) {
      const loc: Loc = { loc_kind: "page", loc_start: im.n, loc_end: null };
      const label = tr("doc.p.pictureLabel", { label: locLabel({ ...loc, loc_anchor: null }) });
      jobs.push({ label, loc, sec: secOf(im.n ?? 0), msgs: extractMessages(o.fileName, mc.chunks.length + j + 1, n, label, k, null, [im.b64], false, o.mode, true) });
    }
  }

  const raw: { title: string; summary: string; loc: Loc; sec: number }[] = [];
  const failed: string[] = [];
  let quotes = 0;
  let badQuotes = 0;
  // 各段的結果（可以同時送出好幾段；收齊後照段落順序合併，結果和一次一段相同）
  const results: (ReturnType<typeof parseExtract> | null)[] = jobs.map(() => null);
  let doneN = 0;
  let fatalErr: unknown = null;
  await pool(
    jobs,
    o.parallel ?? 1,
    async (jb, i) => {
      o.step(tr("doc.p.chunk", { i: Math.min(doneN + 1, jobs.length), n: jobs.length, label: jb.label }), 0.1 + (0.7 * doneN) / jobs.length);
      try {
        results[i] = parseExtract(await withRetry(() => o.ask(jb.msgs)));
        o.log(tr("doc.p.chunkOk", { label: jb.label, n: results[i]!.length }));
      } catch (e) {
        if (e instanceof UserError) fatalErr = e;
        else if (!o.aborted()) {
          failed.push(jb.label);
          o.log(tr("doc.p.chunkFail", { label: jb.label, err: (e as Error).message || tr("doc.p.fail") }), true);
        }
      } finally {
        doneN++;
      }
    },
    () => !!fatalErr || o.aborted(),
  );
  if (fatalErr) throw fatalErr;
  check();
  for (const [i, jb] of jobs.entries()) {
    const got = results[i];
    if (!got) continue;
    for (const c of got) {
      const q = jb.text && c.quote ? locateQuote(jb.text, c.quote) : null;
      if (jb.text && c.quote) {
        if (q) quotes++;
        else badQuotes++;
      }
      const locs = pagesToLocs(c.pages, jb.loc);
      if (!q) {
        for (const loc of locs) raw.push({ title: c.title, summary: c.summary, loc, sec: jb.sec });
        continue;
      }
      // 摘錄所在的頁最準；模型回報的其他頁照樣保留
      const qloc: Loc = q.kind && q.page != null ? { loc_kind: q.kind, loc_start: q.page, loc_end: null } : { ...jb.loc };
      raw.push({ title: c.title, summary: c.summary, loc: { ...qloc, quote: q.quote }, sec: jb.sec });
      for (const loc of locs) if (!sameLoc(loc, qloc)) raw.push({ title: c.title, summary: c.summary, loc, sec: jb.sec });
    }
  }
  if (quotes + badQuotes) o.log(tr("doc.p.quotes", { ok: quotes }) + (badQuotes ? tr("doc.p.badQuotes", { bad: badQuotes }) : ""), badQuotes > quotes);
  if (failed.length) warns.push(tr("doc.p.failedChunks", { n: failed.length, list: failed.slice(0, 6).join(tr("common.listSep")) + (failed.length > 6 ? "…" : "") }));
  if (!raw.length) throw new UserError(tr("doc.p.empty"), tr("doc.p.empty.tip"));

  let items = mergeConcepts(raw);
  o.log(tr("doc.p.merged", { n: items.length }));
  if (items.length > o.maxNodes) {
    check();
    o.step(tr("doc.p.consolidate", { n: o.maxNodes }), 0.84);
    try {
      items = applyConsolidate(await withRetry(() => o.ask(consolidateMessages(items, o.maxNodes))), items, o.maxNodes);
    } catch (e) {
      if (e instanceof UserError) throw e;
      warns.push(tr("doc.p.consolidateFail", { n: o.maxNodes }));
      items = topByCount(items, o.maxNodes);
    }
  }

  check();
  const mode = modeOf(o.mode ?? "concepts");
  // 時間線：依在文件裡出現的先後排
  if (mode.links === "sequence") items = items.slice().sort((a, b) => a.order - b.order);
  o.step(tr("doc.p.links"), 0.92);
  let rel: ReturnType<typeof parseRelate>;
  try {
    rel = parseRelate(await withRetry(() => o.ask(relateMessages(items, o.fileName, o.chat))), items.length);
  } catch (e) {
    if (e instanceof UserError) throw e;
    warns.push(tr("doc.p.linksFail"));
    rel = { title: "", summary: "", links: [] };
  }
  // 關聯只有抽概念用 AI 找的；時間線依先後串起來；其他只連到總覽（AI 照樣寫文件標題與摘要）
  const links = mode.links === "relate" ? rel.links : mode.links === "sequence" ? items.slice(1).map((_, i) => ({ a: i, b: i + 1, reason: tr("af.seq") })) : [];
  return {
    title: rel.title || o.fileName.replace(/\.[^.]+$/, ""),
    summary: rel.summary,
    concepts: items,
    links,
    warns,
  };
}

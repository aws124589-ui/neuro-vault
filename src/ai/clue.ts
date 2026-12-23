/**
 * 線索推理（AI 自動處理的流程，見 src/auto/flows.ts）的提示詞與結果解析。
 * - review：AI 先看過一次，挑出最核心的筆記（和圖演算法的重要度一起決定從哪裡出發）
 * - judge：特製版的建議連結，逐對判斷兩則還沒連起來的筆記之間有沒有隱藏的關係
 * 候選的節點對由 src/graph/clues.ts 用圖演算法找出（不用 AI）。
 */
import type { ChatMessage } from "./client";
import { pt } from "./prompts";

/** 給模型看的內文最多幾個字 */
const BODY_CHARS = 600;
/** review 時最多給幾則筆記 */
export const REVIEW_MAX_NODES = 120;

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "…" : s);

export function buildReviewPrompt(nodes: { label: string; title: string; body: string }[], max: number): ChatMessage[] {
  const list = nodes
    .slice(0, REVIEW_MAX_NODES)
    .map((n) => `${n.label}｜${n.title}｜${clip(n.body.replace(/\s+/g, " "), 60)}`)
    .join("\n");
  return [
    { role: "system", content: pt("clue.review.system", { max }) + "\n" + pt("clue.review.fmt") },
    { role: "user", content: pt("clue.review.list", { list }) },
  ];
}

/** review 的結果：依序的編號（認不得的略過） */
export function parseReview(out: unknown, known: Set<string>): string[] {
  const ids = (out as { ids?: unknown })?.ids;
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  for (const x of ids) if (typeof x === "string" && known.has(x.trim().toUpperCase())) seen.add(x.trim().toUpperCase());
  return [...seen];
}

export interface ClueSide {
  label: string;
  title: string;
  body: string;
}

/** graph：兩者在圖上的位置（共同鄰居的標題、路徑上的標題；都沒有時 far 表示不同群） */
export function buildJudgePrompt(a: ClueSide, b: ClueSide, graph: { common: string[]; path: string[] | null }): ChatMessage[] {
  const side = (n: ClueSide) => `${n.label}｜${n.title}\n${clip(n.body, BODY_CHARS) || "—"}`;
  const where: string[] = [];
  if (graph.common.length) where.push(pt("clue.graph.common", { list: graph.common.join("、") }));
  if (graph.path && graph.path.length > 2) where.push(pt("clue.graph.path", { path: graph.path.join(" → ") }));
  if (!graph.path) where.push(pt("clue.graph.far"));
  else if (!where.length) where.push(pt("clue.graph.none"));
  return [
    { role: "system", content: pt("clue.system") + "\n\n" + pt("clue.fmt") },
    { role: "user", content: pt("clue.user", { a: side(a), b: side(b), graph: where.join("；") }) },
  ];
}

export interface Verdict {
  related: boolean;
  /** 只是同一個主題下顯而易見的關聯（不算發現） */
  obvious: boolean;
  confidence: number;
  title: string;
  finding: string;
  why: string;
}

/** 解析 AI 的判斷；格式不對或不成立時 related = false */
export function parseVerdict(out: unknown): Verdict {
  const o = (out ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const c = Number(o.confidence);
  const v: Verdict = {
    related: o.related === true || o.related === "true",
    obvious: o.obvious === true || o.obvious === "true",
    confidence: Number.isFinite(c) ? Math.max(0, Math.min(1, c > 1 ? c / 100 : c)) : 0,
    title: str(o.title).replace(/^🔍\s*/, "").slice(0, 40),
    finding: str(o.finding),
    why: str(o.why).slice(0, 60),
  };
  if (!v.title || !v.finding || v.obvious) v.related = false;
  return v;
}

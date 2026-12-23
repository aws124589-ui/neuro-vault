/**
 * AI 建議連結：從同分頁還沒連結的節點中，挑出和目標節點真正相關的（最多 3 個）。
 * 提示詞沿用舊版，另外請模型給信心程度。建議本身不儲存（規格）。
 */
import type { Node } from "../data/types";
import type { ChatMessage } from "./client";
import { pt } from "./prompts";
import { labelIndex, nodeLabel, toLabel } from "../core/node-label";

export interface Suggestion {
  id: string;
  /** 12 字內的理由（接受後存成關係的 note） */
  reason: string;
  /** 0～1；模型沒給時為 null */
  confidence: number | null;
}

export const MAX_SUGGESTIONS = 3;
const MAX_CANDIDATES = 80;


const oneLine = (s: string, max: number) => s.replace(/\s+/g, " ").trim().slice(0, max);

/** 候選：同分頁、不是自己、還沒連結、有標題；最多 80 個。 */
export function candidatesFor(target: Node, nodes: Node[], linked: Set<string>): Node[] {
  return nodes.filter((n) => n.id !== target.id && !linked.has(n.id) && n.title.trim()).slice(0, MAX_CANDIDATES);
}

/** 用短編號（N-05）代表節點，比 UUID 省 token，模型也比較不會抄錯。 */
export function buildPrompt(target: Node, candidates: Node[]): ChatMessage[] {
  const user =
    pt("suggest.target", { title: target.title, body: oneLine(target.body, 700) || pt("p.none") }) +
    pt("suggest.cands") +
    candidates.map((c) => `${nodeLabel(c)}｜${oneLine(c.title, 40)}｜${oneLine(c.body, 50)}`).join("\n");
  return [
    { role: "system", content: pt("suggest.system", { max: MAX_SUGGESTIONS }) },
    { role: "user", content: user },
  ];
}

/** 解析模型的回覆：只留下候選裡真的有的編號，去重，最多 3 個。 */
export function parseSuggestions(out: unknown, candidates: Node[]): Suggestion[] {
  const index = labelIndex(candidates);
  const o = (out ?? {}) as Record<string, unknown>;
  const arr = Array.isArray(out) ? out : Array.isArray(o.links) ? o.links : Array.isArray(o.suggestions) ? o.suggestions : [];
  const seen = new Set<string>();
  const res: Suggestion[] = [];
  for (const x of arr as Record<string, unknown>[]) {
    // 容許模型寫成 N-5、N05、5
    const l = toLabel(x?.id ?? x?.node);
    const id = l ? index.get(l) : undefined;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const conf = typeof x.confidence === "number" && Number.isFinite(x.confidence) ? Math.min(1, Math.max(0, x.confidence)) : null;
    res.push({ id, reason: String(x.reason ?? "").trim().slice(0, 40), confidence: conf });
    if (res.length >= MAX_SUGGESTIONS) break;
  }
  return res;
}

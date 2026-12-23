/**
 * 使用者可以在設定頁修改的提示詞（清單驅動：要開放一段，只要在這裡加一筆並補上介面文字）。
 * 只開放「角色、規則、要求」這類文字；拼接用的小片段（標題、分隔符號…）不開放。
 * format: true 表示這段定義了 AI 的輸出格式，程式要靠它解析結果，改錯會讓功能失效。
 */
import type { Key, Lang } from "../../i18n";
import type { FeatureId } from "../params";
import { defaultPrompt, type PromptKey } from "./index";

export interface EditablePrompt {
  key: PromptKey;
  label: Key;
  format?: boolean;
}

export interface PromptGroup {
  id: string;
  label: Key;
  /** 這個頁籤對應的功能（有的話，頁籤裡也能調它的 AI 參數）；只是提示詞片段的頁籤沒有 */
  feature?: FeatureId;
  /** 沒有自己的參數時：提示這段提示詞用在哪個功能 */
  usedBy?: Key;
  items: EditablePrompt[];
}

export const EDITABLE: PromptGroup[] = [
  {
    id: "body",
    label: "pr.g.body",
    feature: "body",
    items: [
      { key: "body.system", label: "pr.i.body.system" },
      { key: "body.req", label: "pr.i.body.req" },
      { key: "body.req.refs", label: "pr.i.body.req.refs" },
      { key: "body.req.facts", label: "pr.i.body.req.facts" },
    ],
  },
  {
    id: "ask",
    label: "pr.g.ask",
    feature: "ask",
    items: [
      { key: "ask.system", label: "pr.i.ask.system" },
      { key: "ask.req", label: "pr.i.ask.req" },
    ],
  },
  {
    id: "tutor",
    label: "pr.g.tutor",
    feature: "tutor",
    items: [
      { key: "tutor.system", label: "pr.i.tutor.system" },
      { key: "tutor.req", label: "pr.i.tutor.req" },
    ],
  },
  { id: "suggest", label: "pr.g.suggest", feature: "suggest", items: [{ key: "suggest.system", label: "pr.i.suggest.system", format: true }] },
  { id: "qa", label: "pr.g.qa", feature: "qa", items: [{ key: "qa.system", label: "pr.i.qa.system" }] },
  { id: "json", label: "pr.g.json", usedBy: "pr.usedBy.qa", items: [{ key: "qa.json", label: "pr.i.qa.json", format: true }] },
  { id: "graph", label: "pr.g.graph", usedBy: "pr.usedBy.qa", items: [
      { key: "graph.rules", label: "pr.i.graph.rules", format: true },
      { key: "graph.level.lean", label: "pr.i.chat.build.lean" },
      { key: "graph.level.normal", label: "pr.i.chat.build.normal" },
      { key: "graph.level.rich", label: "pr.i.chat.build.rich" },
    ] },
  {
    id: "chat",
    label: "pr.g.chat",
    feature: "chat",
    items: [
      { key: "chat.system", label: "pr.i.chat.system" },
      { key: "chat.build", label: "pr.i.chat.build", format: true },
      { key: "chat.build.lean", label: "pr.i.chat.build.lean" },
      { key: "chat.build.normal", label: "pr.i.chat.build.normal" },
      { key: "chat.build.rich", label: "pr.i.chat.build.rich" },
      { key: "chat.extract.user", label: "pr.i.chat.extract", format: true },
      { key: "chat.mode.question", label: "pr.i.chat.mode.question" },
      { key: "chat.mode.chat", label: "pr.i.chat.mode.chat" },
      { key: "chat.mode.discuss", label: "pr.i.chat.mode.discuss" },
      { key: "chat.mode.code", label: "pr.i.chat.mode.code" },
      { key: "chat.mode.problem", label: "pr.i.chat.mode.problem" },
      { key: "chat.build.problem", label: "pr.i.chat.build.problem" },
      { key: "chat.regen.shorter", label: "pr.i.chat.regen.shorter" },
      { key: "chat.regen.longer", label: "pr.i.chat.regen.longer" },
    ],
  },
  {
    id: "doc",
    label: "pr.g.doc",
    feature: "doc",
    items: [
      { key: "doc.system", label: "pr.i.doc.system" },
      { key: "doc.extract.fields", label: "pr.i.doc.extract.fields" },
      { key: "doc.mode.summary.head", label: "pr.i.doc.mode.summary.head" },
      { key: "doc.mode.summary.fields", label: "pr.i.doc.mode.summary.fields" },
      { key: "doc.mode.qa.head", label: "pr.i.doc.mode.qa.head" },
      { key: "doc.mode.qa.fields", label: "pr.i.doc.mode.qa.fields" },
      { key: "doc.mode.timeline.head", label: "pr.i.doc.mode.timeline.head" },
      { key: "doc.mode.timeline.fields", label: "pr.i.doc.mode.timeline.fields" },
      { key: "doc.extract.lang", label: "pr.i.doc.extract.lang" },
      { key: "doc.extract.picture", label: "pr.i.doc.extract.picture" },
      { key: "doc.rel.tasks", label: "pr.i.doc.rel.tasks" },
      { key: "doc.extract.headChat", label: "pr.i.doc.extract.headChat" },
      { key: "doc.rel.tasksChat", label: "pr.i.doc.rel.tasksChat" },
    ],
  },
  {
    id: "assist",
    label: "pr.g.assist",
    feature: "assist",
    items: [
      { key: "assist.system", label: "pr.i.assist.system" },
      { key: "assist.format", label: "pr.i.assist.format", format: true },
      { key: "assist.ops", label: "pr.i.assist.ops", format: true },
    ],
  },
  {
    id: "cluster",
    label: "pr.g.cluster",
    feature: "cluster",
    items: [
      { key: "cluster.system", label: "pr.i.cluster.system" },
      { key: "cluster.fmt", label: "pr.i.cluster.fmt", format: true },
      { key: "cluster.sub", label: "pr.i.cluster.sub" },
      { key: "cluster.assign.system", label: "pr.i.cluster.assign.system" },
      { key: "cluster.assign.fmt", label: "pr.i.cluster.assign.fmt", format: true },
      { key: "cluster.name.system", label: "pr.i.cluster.name.system" },
      { key: "cluster.name.fmt", label: "pr.i.cluster.name.fmt", format: true },
    ],
  },
  {
    id: "evolve",
    label: "pr.g.evolve",
    feature: "evolve",
    items: [
      { key: "evolve.system", label: "pr.i.evolve.system" },
      { key: "evolve.fmt", label: "pr.i.evolve.fmt", format: true },
      { key: "evolve.angles", label: "pr.i.evolve.angles" },
      { key: "evolve.branch", label: "pr.i.evolve.branch" },
      { key: "evolve.far", label: "pr.i.evolve.far" },
      { key: "evolve.ideas.system", label: "pr.i.evolve.ideas.system" },
      { key: "evolve.ideas.fmt", label: "pr.i.evolve.ideas.fmt", format: true },
      { key: "evolve.ideas", label: "pr.i.evolve.ideas" },
    ],
  },
  {
    id: "clue",
    label: "pr.g.clue",
    feature: "clue",
    items: [
      { key: "clue.review.system", label: "pr.i.clue.review" },
      { key: "clue.system", label: "pr.i.clue.system" },
      { key: "clue.fmt", label: "pr.i.clue.fmt", format: true },
    ],
  },
];

export const EDITABLE_KEYS = new Set<string>(EDITABLE.flatMap((g) => g.items.map((i) => i.key)));

/** 一段提示詞最長幾個字 */
export const MAX_PROMPT = 8000;

/** 預設提示詞裡的參數（例如 {max}）；自訂的版本也必須保留 */
export function paramsOf(key: PromptKey, l: Lang): string[] {
  return [...new Set(defaultPrompt(key, l).match(/\{\w+\}/g) ?? [])];
}

/** 自訂的提示詞少了哪些參數 */
export function missingParams(key: PromptKey, l: Lang, text: string): string[] {
  return paramsOf(key, l).filter((p) => !text.includes(p));
}

export type PromptOverrides = Partial<Record<Lang, Partial<Record<PromptKey, string>>>>;

/** 驗證設定裡的自訂提示詞：只留開放的 key、字串、長度合理、參數齊全、和預設不同 */
export function sanitizePrompts(raw: unknown, langs: readonly Lang[]): PromptOverrides {
  const out: PromptOverrides = {};
  if (!raw || typeof raw !== "object") return out;
  for (const l of langs) {
    const r = (raw as Record<string, unknown>)[l];
    if (!r || typeof r !== "object") continue;
    const o: Partial<Record<PromptKey, string>> = {};
    for (const [k, v] of Object.entries(r)) {
      if (!EDITABLE_KEYS.has(k) || typeof v !== "string" || !v.trim() || v.length > MAX_PROMPT) continue;
      const key = k as PromptKey;
      if (v === defaultPrompt(key, l) || missingParams(key, l, v).length) continue;
      o[key] = v;
    }
    if (Object.keys(o).length) out[l] = o;
  }
  return out;
}

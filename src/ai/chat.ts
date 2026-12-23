/**
 * 對話：和使用者多輪討論，同時把討論整理成知識圖（草稿節點、連結、補進既有筆記的內文）。
 * 和問答不同：可以用一般知識延伸討論（但要標出哪些來自筆記），並保留前幾輪的對話。
 * 每一輪都重新挑出和話題相關的筆記，放在最新一則訊息裡；舊的對話只留文字，不重複附筆記。
 * 對話紀錄的保存在 ui/chat-panel.ts（規格 §2.8）；這裡只組提示詞。
 */
import { isCodeNode, isSealedNode, type Node, type Relation } from "../data/types";
import { STATUSES, statusOf } from "../core/problem";
import type { Key } from "../i18n";
import type { ChatMessage } from "./client";
import type { QaNode } from "./qa";
import { type PromptKey, pt } from "./prompts";
import { nodeLabel } from "../core/node-label";
import { splitBudget } from "../doc/file-text";

/**
 * 對話情境：在系統提示詞後面加一段說明，改變模型的回答方式（提示詞 key 是 chat.mode.<id>，可以在設定裡修改）。
 * 清單驅動：加一個情境只要在這裡加一筆，並補上提示詞與介面文字。
 */
export const CHAT_MODES = [
  { id: "question", icon: "❓", label: "chat.mode.question" },
  { id: "chat", icon: "☕", label: "chat.mode.chat" },
  { id: "discuss", icon: "💬", label: "chat.mode.discuss" },
  { id: "code", icon: "⌨", label: "chat.mode.code" },
  { id: "problem", icon: "⚠", label: "chat.mode.problem" },
] as const satisfies readonly { id: string; icon: string; label: Key }[];
export type ChatMode = (typeof CHAT_MODES)[number]["id"];
export const DEFAULT_MODE: ChatMode = "discuss";
export const isChatMode = (v: unknown): v is ChatMode => CHAT_MODES.some((m) => m.id === v);

/**
 * 邊聊邊建圖的強度：精簡只建結論；標準加上主要名詞；積極把名詞都建成草稿，回答完再補抽一次（extract）。
 * 提示詞 key 是 chat.build.<id>（可以在設定裡修改）。清單驅動：加一種強度只要加一筆，並補上提示詞與介面文字。
 */
export const BUILD_LEVELS = [
  { id: "lean", icon: "◔", label: "chat.level.lean", tip: "chat.level.lean.tip", extract: false },
  { id: "normal", icon: "◑", label: "chat.level.normal", tip: "chat.level.normal.tip", extract: false },
  { id: "rich", icon: "●", label: "chat.level.rich", tip: "chat.level.rich.tip", extract: true },
] as const satisfies readonly { id: string; icon: string; label: Key; tip: Key; extract: boolean }[];
export type BuildLevel = (typeof BUILD_LEVELS)[number]["id"];
export const DEFAULT_LEVEL: BuildLevel = "rich";
export const isBuildLevel = (v: unknown): v is BuildLevel => BUILD_LEVELS.some((l) => l.id === v);
export const levelOf = (id: BuildLevel) => BUILD_LEVELS.find((l) => l.id === id) ?? BUILD_LEVELS[2];

/** 補抽名詞：每次最多幾個、給模型看的既有筆記最多幾則 */
export const EXTRACT_MAX = 8;
const EXTRACT_NOTES = 120;

/** 回答完補抽名詞的提示詞：附上既有筆記與草稿的標題，避免重複 */
export function buildExtractPrompt(answer: string, notes: { label: string; title: string }[], drafts: string[]): ChatMessage[] {
  const list = notes.slice(0, EXTRACT_NOTES).map((n) => `${n.label}｜${n.title}`).join("\n") || pt("p.none");
  return [
    { role: "system", content: pt("chat.extract.system") },
    {
      role: "user",
      content: pt("chat.extract.user", { max: EXTRACT_MAX, notes: list, drafts: drafts.join(pt("p.listSep")) || pt("p.none"), answer: answer.trim() }),
    },
  ];
}

/** 標記行的欄位不能有分隔符號與換行 */
const field = (v: unknown, max: number) => String(v ?? "").replace(/[｜|\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * 補抽的結果（JSON）→ 建圖標記行（@節點、@連結），交給 GraphStreamParser 解析：
 * 去重（既有節點、草稿）、編號對回節點、連到還沒出現的新名詞，都和邊答邊建圖用同一套規則。
 */
export function extractToTags(out: unknown): string {
  const o = (out ?? {}) as Record<string, unknown>;
  const arr = Array.isArray(out) ? out : Array.isArray(o.nodes) ? o.nodes : Array.isArray(o.terms) ? o.terms : [];
  const lines: string[] = [];
  const links: string[] = [];
  for (const x of (arr as Record<string, unknown>[]).slice(0, EXTRACT_MAX)) {
    const title = field(x?.title ?? x?.name, 40);
    if (!title) continue;
    lines.push(`@節點 ${title}｜${field(x.body ?? x.definition, 300)}｜`);
    for (const l of (Array.isArray(x.links) ? x.links : []).slice(0, 3)) {
      const target = field(l, 40);
      if (target && target !== title) links.push(`@連結 ${title}｜${target}｜${pt("chat.extract.why")}`);
    }
  }
  // 連結放在全部節點之後，連到同一批的新名詞時對方已經存在
  return [...lines, ...links].join("\n");
}

/** 重新回答的方式：再答一次、更精簡、更詳細 */
export type Regen = "again" | "shorter" | "longer";

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

/** 保留最近幾則對話、每則最多幾個字 */
export const HISTORY_TURNS = 8;
const TURN_CHARS = 800;
/**
 * 沒激活的筆記每則至少給模型看的內文長度；文件、對話、程式碼節點給多一點（截一半的程式碼沒有用）。
 * 實際上沒激活的筆記合計分 refBudget：短的給全文，用不完的留給長的，所以筆記不多時通常全部給全文。
 */
export const BODY_CHARS = 250;
export const FILE_CHARS = 1200;
/** 沒激活的筆記合計可以用上下文長度的多少；線上服務（沒有上下文長度）合計給 REF_ONLINE 字（太多會很花 token） */
const REF_SHARE = 0.25;
export const REF_ONLINE = 12000;
/** 激活的節點每則至少給這麼多字（上下文很小時也一樣） */
export const FOCUS_MIN_CHARS = 800;
/** 激活節點合計可以用上下文長度的多少（1 字約當 1 token 估算，中文大致如此；其餘留給提示詞、對話紀錄、附檔與回答） */
const FOCUS_SHARE = 0.5;
/** 參考範圍超過上下文長度的這個比例時提醒（要留空間給回答） */
export const OVER_SHARE = 0.8;

/** 激活節點合計的字數：本機模型依「設定 → AI 模型」的上下文長度；線上服務（沒有上下文長度）不限制 */
export const focusBudget = (ctx: number | null): number => (ctx == null ? Infinity : Math.floor(ctx * FOCUS_SHARE));

/** 沒激活的筆記合計的字數 */
export const refBudget = (ctx: number | null): number => (ctx == null ? REF_ONLINE : Math.floor(ctx * REF_SHARE));

/** 沒激活的這則至少給多少字 */
const minChars = (n: Node) => (isSealedNode(n) || isCodeNode(n) ? FILE_CHARS : BODY_CHARS);

const flat = (body: string) => body.replace(/\s+/g, " ").trim();

/**
 * 每則筆記給模型看的字數上限：激活的平分 focusBudget、每則至少 FOCUS_MIN_CHARS；
 * 沒激活的平分 refBudget、每則至少 BODY_CHARS（文件、對話、程式碼 FILE_CHARS）。兩種都是短的用不完的留給其他則。
 * ctx 是上下文長度（token），null 表示線上服務、激活的不限制。
 */
export function noteLimits(notes: QaNode[], ctx: number | null): Map<string, number> {
  const out = new Map<string, number>();
  const focus = notes.filter((c) => c.depth === 0);
  const quota = splitBudget(
    focus.map((c) => flat(c.node.body).length),
    focusBudget(ctx),
  );
  focus.forEach((c, i) => out.set(c.node.id, Math.max(FOCUS_MIN_CHARS, quota[i])));
  const rest = notes.filter((c) => c.depth !== 0);
  const share = splitBudget(
    rest.map((c) => flat(c.node.body).length),
    refBudget(ctx),
  );
  rest.forEach((c, i) => out.set(c.node.id, Math.max(minChars(c.node), share[i])));
  return out;
}

/** 使用者附上的檔案（文字已經依預算截好；沒有文字的檔案內容在 images 裡） */
export interface PromptFile {
  name: string;
  text: string;
}


export interface ChatPromptInput {
  history: ChatTurn[];
  message: string;
  notes: QaNode[];
  relations: Relation[];
  /** 邊聊邊建圖 */
  build: boolean;
  /** 還沒加入的草稿節點標題（可以連到它們） */
  drafts?: string[];
  /** 情境（不給時是預設的「討論」） */
  mode?: ChatMode;
  /** 建圖強度（不給時是預設的「積極」） */
  level?: BuildLevel;
  /** 這段對話附上的檔案（每一輪都附上，模型才不會忘記） */
  files?: PromptFile[];
  /** 給視覺模型看的圖片（附上的圖片檔、掃描版 PDF） */
  images?: string[];
  /** 個人知識庫的段落（kbPromptBlock 產生） */
  kb?: string;
  /** 模型的上下文長度（激活節點依它分配字數）；null 或不給表示線上服務，激活的不限制 */
  ctx?: number | null;
  /** 問題解決情境：這個分頁的全部節點與關係（從中挑出問題圖當上下文） */
  problem?: { nodes: Node[]; relations: Relation[] };
}

/** 問題圖最多給幾個節點、說明給幾個字 */
const PROBLEM_MAX = 80;
const PROBLEM_BODY = 60;

/** 問題解決的上下文：分頁裡的問題、原因、解法（編號、類型、狀態、標題、說明）與它們之間有方向的關係 */
export function problemGraphText(nodes: Node[], relations: Relation[]): string {
  const kinds = ["question", "cause", "solution"];
  const ps = nodes.filter((n) => kinds.includes(n.type)).slice(0, PROBLEM_MAX);
  if (!ps.length) return pt("chat.problem.none");
  const byId = new Map(ps.map((n) => [n.id, n]));
  const lines = ps.map((n) => {
    const st = STATUSES[n.type] ? pt(`problem.status.${n.type}.${statusOf(n) ?? "null"}` as PromptKey) : "—";
    const body = flat(n.body).slice(0, PROBLEM_BODY);
    return `${nodeLabel(n)}｜${pt(`problem.type.${n.type}` as PromptKey)}｜${st}｜${n.title}｜${body}`;
  });
  const links = relations
    .filter((r) => byId.has(r.from_id) && byId.has(r.to_id) && ["cause_of", "solves", "sub_of"].includes(r.type))
    .map((r) => `${nodeLabel(byId.get(r.from_id)!)} → ${nodeLabel(byId.get(r.to_id)!)}：${pt(`problem.rel.${r.type}` as PromptKey)}`);
  return pt("chat.problem.graph", { nodes: lines.join("\n"), links: links.length ? pt("chat.problem.links", { links: links.join("\n") }) : "" });
}

/** 重新回答「更精簡／更詳細」時送給模型的要求（上一個回答會放在對話歷史裡） */
export const regenRequest = (kind: Exclude<Regen, "again">) => pt(kind === "shorter" ? "chat.regen.shorter" : "chat.regen.longer");

export function buildChatPrompt(p: ChatPromptInput): ChatMessage[] {
  const inCtx = new Map(p.notes.map((c) => [c.node.id, c.node]));
  const limits = noteLimits(p.notes, p.ctx ?? null);
  const notes = p.notes
    .map((c) => {
      const limit = limits.get(c.node.id)!;
      const body = flat(c.node.body);
      const text = body.slice(0, limit) + (body.length > limit ? "…" : "") || pt("p.noBody");
      return `${c.depth === 0 ? "★" : ""}${nodeLabel(c.node)}｜${c.node.title}｜${text}`;
    })
    .join("\n");
  const links = p.relations
    .filter((r) => inCtx.has(r.from_id) && inCtx.has(r.to_id))
    .map((r) => `${nodeLabel(inCtx.get(r.from_id)!)} — ${nodeLabel(inCtx.get(r.to_id)!)}${r.note ? `（${r.note}）` : ""}`)
    .join("\n");
  const focused = p.notes.some((c) => c.depth === 0);
  const files = (p.files ?? []).map((f) => pt("chat.file", { name: f.name, text: f.text.trim() || pt("chat.fileImages") })).join("\n\n");
  const last =
    (files ? pt("chat.files", { files }) : "") +
    (notes ? pt("chat.notes", { notes }) : pt("chat.noNotes")) +
    (links ? pt("chat.links", { links }) : "") +
    (focused ? pt("chat.focused") : "") +
    (p.build && p.drafts?.length ? pt("chat.drafts", { list: p.drafts.join(pt("p.listSep")) }) : "") +
    (p.kb ?? "") +
    (p.problem ? problemGraphText(p.problem.nodes, p.problem.relations) : "") +
    pt("chat.user", { msg: p.message.trim() });
  const history = p.history.slice(-HISTORY_TURNS).map((t) => ({
    role: t.role,
    content: t.content.length > TURN_CHARS ? t.content.slice(0, TURN_CHARS) + "…" : t.content,
  }));
  const mode = pt(`chat.mode.${p.mode ?? DEFAULT_MODE}`);
  const user: ChatMessage = { role: "user", content: last };
  if (p.images?.length) user.images = p.images;
  const build = p.build ? pt("chat.build") + pt(`chat.build.${p.level ?? DEFAULT_LEVEL}`) + (p.problem ? pt("chat.build.problem") : "") : "";
  return [{ role: "system", content: pt("chat.system") + mode + build }, ...history, user];
}

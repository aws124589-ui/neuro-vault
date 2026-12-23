/**
 * AI 助手：依說明 Q&A 回答「這個程式怎麼用」，建議使用者可以按的功能，也能代為操作（第 3 批）。
 * - 看得到介面狀態（目前分頁、是否鎖定、AI 是否設定好…）、**目前分頁的節點編號、標題、格子座標**與上色的區塊
 *   （分頁鎖定時都不給）；內文只給使用者在問題裡指名的節點（要重寫或補充時用，最多 MAX_BODIES 個），其他讀內容是「問答」的工作
 * - 先用說明的搜尋找出相關條目，只把那幾條交給 AI（整份太長，本地模型的上下文裝不下）
 * - AI 用固定的文字標記：[#條目id] 依據、[[action:功能id]]／[[set:設定分類id]] 打開功能、
 *   [[do:操作|參數|參數]] 代操作（每一步一顆按鈕，使用者按了才執行）。
 *   程式把標記拿掉再顯示；不認得的 id、操作一律忽略（任何模型都能用，不需要工具呼叫）
 * - 對話不保存
 */
import type { HelpItem, HelpRef } from "../help";
import { ASSIST_HIDDEN, isActionId, isSectionId } from "../app/registry-ids";
import { type PromptKey, pt } from "./prompts";
import { labelOf, labelRe } from "../core/node-label";
import type { ChatMessage } from "./client";

/** 給 AI 看的節點：編號、標題、格子座標（和畫面上方的 X、Y 相同）、是否固定 */
export interface AssistNode {
  label: string;
  title: string;
  cx: number;
  cy: number;
  pinned: boolean;
  /** 問題解決的節點類型（question、cause、solution；其他類型不給）與狀態（null 是預設） */
  kind?: string;
  status?: string | null;
}

/** 問題、原因、解法：「｜問題：處理中」這種標示 */
function kindText(n: AssistNode): string {
  if (!n.kind) return "";
  const k = pt(`assist.kind.${n.kind}` as PromptKey);
  return `｜${n.kind === "cause" ? k : `${k}：${pt(`assist.st.${n.kind}.${n.status ?? "null"}` as PromptKey)}`}`;
}

/** 使用者指名的節點內文 */
export interface AssistBody {
  label: string;
  title: string;
  body: string;
  /** 和這個節點連著的節點（編號｜標題）；沒有給時不列 */
  links?: string[];
}

/** 介面狀態與目前分頁的節點標題（沒有內文） */
export interface AssistState {
  lang: string;
  tab: string;
  locked: boolean;
  tabs: number;
  nodes: number;
  password: "none" | "basic" | "strong";
  ai: string;
  aiReady: boolean;
  mode: string;
  /** 目前分頁授權給 AI：新增與補充的步驟自動執行 */
  authorized: boolean;
  /** 目前分頁的節點（編號、標題、座標）；鎖定時是空的 */
  titles: AssistNode[];
  /** 上色的區塊（顏色用名稱）；鎖定時是空的 */
  zones: { bx: number; by: number; color: string }[];
}

/** 可以建議的功能（給 AI 看的清單）：ref 是 action:xx 或 set:xx */
export interface AssistAction {
  ref: string;
  label: string;
}

export interface AssistTurn {
  q: string;
  a: string;
}

/** AI 提出的一步操作：[[do:op|a|b]] */
export interface AssistOp {
  op: string;
  args: string[];
}

/** 同一次對話最多帶前面幾輪 */
export const MAX_HISTORY = 3;
/** 給 AI 看的節點標題最多幾個 */
export const MAX_TITLES = 150;
/** 一次回答最多幾步操作（好幾個節點做同一件事只算一步） */
export const MAX_OPS = 20;
/** 指名的節點最多給幾個的內文 */
export const MAX_BODIES = 3;
/** 每個內文最多給幾個字 */
export const BODY_CHARS = 1500;
/** 上色的區塊最多列幾個 */
export const MAX_ZONES = 60;

export function stateText(s: AssistState): string {
  return pt("assist.state", {
    lang: s.lang,
    tab: s.tab,
    lock: pt(s.locked ? "assist.locked" : "assist.unlocked"),
    nodes: s.nodes,
    tabs: s.tabs,
    pw: pt(`assist.pw.${s.password}`),
    ai: s.aiReady ? s.ai : pt("assist.noAi"),
    mode: s.mode,
    auth: pt(s.authorized ? "assist.auth.on" : "assist.auth.off"),
  });
}

function titlesText(s: AssistState): string {
  if (s.locked) return pt("assist.titles.locked");
  if (!s.titles.length) return pt("assist.titles.none");
  const list = s.titles
    .slice(0, MAX_TITLES)
    .map((n) => `${n.label}｜${n.title.replace(/\s+/g, " ").trim().slice(0, 40) || pt("p.untitled")}｜${n.cx},${n.cy}${n.pinned ? "｜📌" : ""}${kindText(n)}`);
  return list.join("\n") + (s.titles.length > MAX_TITLES ? "\n" + pt("assist.titles.more", { n: s.titles.length - MAX_TITLES }) : "");
}

function zonesText(s: AssistState): string {
  if (s.locked || !s.zones.length) return pt("assist.zones.none");
  const list = s.zones.slice(0, MAX_ZONES).map((z) => `${z.bx},${z.by}｜${z.color}`);
  return list.join("\n") + (s.zones.length > MAX_ZONES ? "\n" + pt("assist.zones.more", { n: s.zones.length - MAX_ZONES }) : "");
}

/**
 * 問題裡指名的節點（編號，或 2 個字以上的完整標題，長的優先），依出現順序、最多 max 個。
 * 只有這些節點的內文會交給 AI（使用者要重寫或補充時才看得到原文）。
 */
export function pickNamed(text: string, nodes: { label: string; title: string }[], max = MAX_BODIES): string[] {
  const found: { at: number; label: string }[] = [];
  const labels = new Set(nodes.map((n) => n.label));
  for (const m of text.matchAll(labelRe())) {
    const lb = labelOf(m[1], m[2]);
    if (labels.has(lb)) found.push({ at: m.index ?? 0, label: lb });
  }
  let low = text.toLowerCase();
  const byLength = nodes.filter((n) => [...n.title.trim()].length >= 2).sort((a, b) => b.title.length - a.title.length);
  for (const n of byLength) {
    const t = n.title.trim().toLowerCase();
    const at = low.indexOf(t);
    if (at < 0) continue;
    found.push({ at, label: n.label });
    // 蓋掉已經對到的標題，短標題不會再對到長標題裡的一段
    low = low.slice(0, at) + " ".repeat(t.length) + low.slice(at + t.length);
  }
  const out: string[] = [];
  for (const f of found.sort((a, b) => a.at - b.at)) if (!out.includes(f.label)) out.push(f.label);
  return out.slice(0, max);
}

/** 指名的節點最多列幾個連著的節點 */
const MAX_LINKS = 20;

function bodiesText(bodies: AssistBody[]): string {
  return bodies
    .map((b) => {
      const body = b.body.trim();
      const cut = [...body].length > BODY_CHARS ? [...body].slice(0, BODY_CHARS).join("") + "…" : body;
      const more = b.links && b.links.length > MAX_LINKS ? "…" : "";
      const links = b.links ? "\n" + pt("assist.bodies.links", { list: b.links.length ? b.links.slice(0, MAX_LINKS).join("、") + more : pt("assist.bodies.noLinks") }) : "";
      return `${b.label}｜${b.title || pt("p.untitled")}\n${cut || pt("assist.bodies.empty")}${links}`;
    })
    .join("\n\n");
}

const itemText = (it: HelpItem) =>
  `[#${it.id}] ${it.q}\n${it.a}` + (it.refs.length ? `\n（${it.refs.map((r) => `${r.kind}:${r.id}`).join(" ")}）` : "");

export function buildMessages(o: {
  question: string;
  items: HelpItem[];
  state: AssistState;
  actions: AssistAction[];
  history: AssistTurn[];
  /** 使用者指名的節點內文（沒有時不給這一段） */
  bodies?: AssistBody[];
  /** 個人知識庫的段落（kbPromptBlock 產生） */
  kb?: string;
}): ChatMessage[] {
  const system =
    pt("assist.system") +
    "\n\n" +
    pt("assist.format") +
    "\n\n" +
    pt("assist.ops", { max: MAX_OPS }) +
    "\n\n" +
    pt("assist.actions") +
    "\n" +
    o.actions.map((a) => `${a.ref}｜${a.label}`).join("\n");
  const msgs: ChatMessage[] = [{ role: "system", content: system }];
  for (const h of o.history.slice(-MAX_HISTORY)) msgs.push({ role: "user", content: h.q }, { role: "assistant", content: h.a });
  const refs = o.items.length ? o.items.map(itemText).join("\n\n") : pt("assist.noRefs");
  msgs.push({
    role: "user",
    content:
      `${pt("assist.stateHead")}\n${stateText(o.state)}\n\n${pt("assist.titlesHead")}\n${titlesText(o.state)}\n\n` +
      `${pt("assist.zonesHead")}\n${zonesText(o.state)}\n\n` +
      (o.bodies?.length && !o.state.locked ? `${pt("assist.bodiesHead")}\n${bodiesText(o.bodies)}\n\n` : "") +
      (o.kb ? pt("kb.assist") + o.kb : "") +
      `${pt("assist.refsHead")}\n${refs}\n\n${pt("assist.question")}\n${o.question}\n\n${pt("assist.reminder")}`,
  });
  return msgs;
}

/**
 * [[action:x]] [[set:x]] [#id] [#action:x]（有些模型會這樣寫） [[do:op|a|b]]（內文可以換行）。
 * do 的參數裡可以有單獨的「]」（程式碼的 a[i]）；``` 包住的程式碼裡連「]]」都可以有
 */
const TOKEN = /\[\[\s*(action|set)\s*:\s*([\w-]+)\s*\]\]|\[#\s*(action|set)\s*:\s*([\w-]+)\s*\]|\[#([\w.-]+)\]|\[\[\s*do\s*:\s*((?:```[\s\S]*?```|[^\]]|\](?!\]))+?)\s*\]\]/g;

/** 用「|」「｜」分開參數，``` 包住的程式碼裡的不算 */
export function splitArgs(s: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (const p of s.split(/(```[\s\S]*?(?:```|$))/)) {
    if (p.startsWith("```")) {
      cur += p;
      continue;
    }
    const parts = p.split(/[|｜]/);
    cur += parts[0];
    for (const x of parts.slice(1)) {
      out.push(cur);
      cur = x;
    }
  }
  out.push(cur);
  return out;
}

/** 串流中顯示用：拿掉完整的標記，也藏起還沒收完的「[」開頭片段 */
export function visibleText(raw: string): string {
  return raw
    .replace(TOKEN, "")
    // 完整的標記已經拿掉，剩下的 [[do: 都是還沒收完的
    .replace(/\[\[\s*do\s*:[\s\S]*$/, "")
    .replace(/\[\[?[^\]\n]{0,80}$/, "")
    .replace(/[ \t]+([。，、；：！？）」\n])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface ParsedReply {
  text: string;
  refs: HelpRef[];
  cites: string[];
  ops: AssistOp[];
  /** 超過 MAX_OPS 沒列出的步數 */
  dropped: number;
}

/**
 * 解析完整的回答：功能與依據各自去重，只留認得的 id（依據要在這次給 AI 的條目裡）；
 * 操作只留 opIds 裡有的，依出現順序，最多 MAX_OPS 步（重複的同一步只留一次）。
 */
export function parseReply(raw: string, known: Set<string>, opIds: ReadonlySet<string> = new Set()): ParsedReply {
  const refs: HelpRef[] = [];
  const cites: string[] = [];
  const ops: AssistOp[] = [];
  let dropped = 0;
  const addRef = (kind: string, id: string) => {
    if (refs.some((r) => r.kind === kind && r.id === id)) return;
    if (kind === "action" && isActionId(id) && !ASSIST_HIDDEN.includes(id)) refs.push({ kind, id });
    else if (kind === "set" && isSectionId(id)) refs.push({ kind, id });
  };
  for (const m of raw.matchAll(TOKEN)) {
    if (m[1]) addRef(m[1], m[2]);
    else if (m[3]) addRef(m[3], m[4]);
    else if (m[5]) {
      if (known.has(m[5]) && !cites.includes(m[5])) cites.push(m[5]);
    } else if (m[6]) {
      const [op, ...args] = splitArgs(m[6]);
      const key = op.trim().toLowerCase();
      if (!opIds.has(key)) continue;
      const one = { op: key, args: args.map((a) => a.trim()) };
      if (ops.some((o) => o.op === one.op && o.args.join("|") === one.args.join("|"))) continue;
      if (ops.length >= MAX_OPS) dropped++;
      else ops.push(one);
    }
  }
  return { text: visibleText(raw), refs, cites, ops, dropped };
}

/**
 * 回答說了要動手（「我來幫你刪除…」），卻沒有寫出操作標記：本機小模型偶爾會這樣。
 * 這時再問一次、只要標記（repairMessages），把按鈕補上。
 */
const PROMISE = /(我|這就)(來|會|先|將|就)?(幫|為|替|把)|幫你|\b(I'll|I will|Let me)\b/i;
export const promisesOps = (text: string) => PROMISE.test(text);

export function repairMessages(msgs: ChatMessage[], raw: string): ChatMessage[] {
  return [...msgs, { role: "assistant", content: raw }, { role: "user", content: pt("assist.repair", { max: MAX_OPS }) }];
}

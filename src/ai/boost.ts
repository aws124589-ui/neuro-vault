/**
 * 增強補齊：先問再補。
 * 1. 出題：讀節點與參考節點，提出 N 個內文沒回答、讀者最想知道的問題（N＝強度）
 * 2. 回答：每題各問一次，得到補充內文（可以用模型自己的知識；答不出來時回覆「無法回答」標記）
 * 3. 整合：把補充內文整理成大綱，接在原本的內文後面（原文由程式直接放在第一段，不交給 AI 改寫）
 * 這裡只有提示詞與解析；送出請求在 boost-run.ts。
 */
import type { ChatMessage } from "./client";
import { type BodyRef, type RefSource, cleanBody } from "./body";
import { pt } from "./prompts";

/** 強度（問題數）的範圍與預設 */
export const BOOST_MIN = 1;
export const BOOST_MAX = 10;
export const BOOST_DEF = 3;

export const clampBoost = (n: unknown): number => {
  const v = Math.round(Number(n));
  return Number.isFinite(v) ? Math.min(BOOST_MAX, Math.max(BOOST_MIN, v)) : BOOST_DEF;
};

/** 一題與它的補充內文；a 是 null 表示答不出來或失敗，on 是使用者有沒有勾選 */
export interface BoostItem {
  q: string;
  a: string | null;
  on: boolean;
}

function refList(refs: BodyRef[]): string {
  return refs
    .map((r) => `${r.label}｜${r.title}｜${r.body.replace(/\s+/g, " ").trim().slice(0, 500) || pt("p.noBody")}${r.note ? pt("body.relNote", { note: r.note }) : ""}`)
    .join("\n");
}

/** 筆記與參考筆記（出題、回答共用） */
function noteText(title: string, body: string, refs: BodyRef[], source: RefSource): string {
  return (
    pt("body.title", { title: title.trim() || pt("p.untitled") }) +
    pt("body.current", { body: body.trim() || pt("body.empty") }) +
    (refs.length ? pt("body.refs", { where: pt(source === "active" ? "body.where.active" : "body.where.linked"), list: refList(refs) }) : "")
  );
}

export function buildQuestionsPrompt(title: string, body: string, refs: BodyRef[], source: RefSource, n: number): ChatMessage[] {
  return [
    { role: "system", content: pt("boost.q.system") + "\n" + pt("boost.q.fmt") },
    { role: "user", content: noteText(title, body, refs, source) + pt("boost.q.req", { n }) },
  ];
}

/** 解析題目：{"questions":[…]}；去掉空白、重複的，最多 n 題 */
export function parseQuestions(raw: unknown, n: number): string[] {
  const arr = (raw as { questions?: unknown })?.questions ?? raw;
  const out: string[] = [];
  for (const x of Array.isArray(arr) ? arr : []) {
    const s = String(typeof x === "object" && x ? ((x as { q?: unknown; question?: unknown }).q ?? (x as { question?: unknown }).question ?? "") : (x ?? ""))
      .replace(/^\s*(\d+[.、)]|[-*・])\s*/, "")
      .trim();
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= n) break;
  }
  return out;
}

export function buildAnswerPrompt(title: string, body: string, refs: BodyRef[], source: RefSource, q: string): ChatMessage[] {
  return [
    { role: "system", content: pt("boost.a.system") },
    { role: "user", content: noteText(title, body, refs, source) + pt("ask.question", { q: q.trim() }) + pt("boost.a.req", { none: pt("boost.none") }) },
  ];
}

/** 整理回答；答不出來（回覆無法回答的標記）或是空的時回傳 null */
export function cleanAnswer(text: string): string | null {
  const a = cleanBody(text);
  const none = pt("boost.none").replace(/[（）()\s]/g, "");
  const bare = a.replace(/[（）()\s。.]/g, "");
  if (!bare || bare === none || (a.length < 40 && bare.includes(none))) return null;
  return a;
}

export function buildOutlinePrompt(title: string, body: string, items: BoostItem[]): ChatMessage[] {
  const list = items.map((it, i) => pt("boost.m.item", { i: i + 1, q: it.q, a: it.a ?? "" })).join("\n\n");
  return [
    { role: "system", content: pt("boost.m.system") },
    { role: "user", content: pt("boost.m.user", { title: title.trim() || pt("p.untitled"), body: body.trim() || pt("body.empty"), list }) + pt("boost.m.req") },
  ];
}

/** 最後的內文：第一段是原本的內文（原封不動），後面接大綱 */
export function composeBoosted(body: string, outline: string): string {
  const head = body.trim();
  const tail = cleanBody(outline);
  if (!tail) return head;
  return head ? `${head}\n\n${tail}` : tail;
}

/** 要拿去整合的題目：有勾選、而且有答案 */
export const usableItems = (items: BoostItem[]) => items.filter((it) => it.on && !!it.a);

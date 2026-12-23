/**
 * 增強補齊的請求（提示詞與解析在 boost.ts）：出題、回答、整合。
 * 節點面板分三步跑（中間讓使用者勾選題目）；總覽與 AI 自動處理用 boostBody 一次跑完。
 * AI 參數：出題與整合用「內文補齊」（body），回答用「內文問答」（ask）。
 */
import type { BodyRef, RefSource } from "./body";
import { type BoostItem, buildAnswerPrompt, buildOutlinePrompt, buildQuestionsPrompt, cleanAnswer, composeBoosted, parseQuestions, usableItems } from "./boost";
import { chatJson, chatStream, isAborted } from "./client";
import { pool } from "../core/pool";
import { t } from "../i18n";

export interface BoostCtx {
  title: string;
  body: string;
  refs: BodyRef[];
  source: RefSource;
}

export interface BoostOpts {
  /** 新的請求 id（停止時呼叫端會取消） */
  request(): string;
  /** 同一個節點的題目同時問幾題（併發設定） */
  parallel: number;
  stopped(): boolean;
}

/** 出題；一題都沒有時拋出錯誤 */
export async function askQuestions(cx: BoostCtx, n: number, o: BoostOpts): Promise<string[]> {
  const raw = await chatJson(buildQuestionsPrompt(cx.title, cx.body, cx.refs, cx.source, n), { requestId: o.request(), feature: "body" });
  const qs = parseQuestions(raw, n);
  if (!qs.length) throw new Error(t("boost.noQ"));
  return qs;
}

/** 逐題回答（可以同時好幾題）；答不出來或失敗的是 null。onAnswer 在每題答完時呼叫。停止時拋出中止 */
export async function answerAll(cx: BoostCtx, qs: string[], o: BoostOpts, onAnswer?: (i: number, a: string | null) => void): Promise<(string | null)[]> {
  const out: (string | null)[] = qs.map(() => null);
  await pool(
    qs,
    o.parallel,
    async (q, i) => {
      try {
        out[i] = cleanAnswer(await chatStream(buildAnswerPrompt(cx.title, cx.body, cx.refs, cx.source, q), () => {}, { requestId: o.request(), feature: "ask" }));
      } catch (e) {
        if (isAborted(e)) return;
        out[i] = null;
      }
      onAnswer?.(i, out[i]);
    },
    o.stopped,
  );
  // 和請求被取消一樣（isAborted 認得），呼叫端不算失敗
  if (o.stopped()) throw new Error("Aborted");
  return out;
}

/** 把勾選的補充內文整理成大綱，回傳最後的內文（第一段是原文）；onPart 是大綱的串流片段 */
export async function mergeOutline(cx: BoostCtx, items: BoostItem[], o: BoostOpts, onPart: (p: string) => void = () => {}): Promise<string> {
  const use = usableItems(items);
  if (!use.length) throw new Error(t("boost.noA"));
  const outline = await chatStream(buildOutlinePrompt(cx.title, cx.body, use), onPart, { requestId: o.request(), feature: "body" });
  const text = composeBoosted(cx.body, outline);
  if (text.trim() === cx.body.trim()) throw new Error(t("boost.noA"));
  return text;
}

/** 一次跑完（總覽、AI 自動處理）：回傳最後的內文；沒有可用的補充內文時回傳 null。呼叫次數是題數＋2 */
export async function boostBody(cx: BoostCtx, n: number, o: BoostOpts): Promise<string | null> {
  const qs = await askQuestions(cx, n, o);
  const as = await answerAll(cx, qs, o);
  const items: BoostItem[] = qs.map((q, i) => ({ q, a: as[i], on: true }));
  if (!usableItems(items).length) return null;
  return mergeOutline(cx, items, o);
}

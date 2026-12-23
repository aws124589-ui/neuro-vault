/**
 * 書僮（筆記模式右邊）：針對一則筆記的多輪問答。
 * 筆記內文、相關的筆記放在 system 訊息（每一輪都一樣），接著是最近幾輪對話，最後是這次的問題（反白的段落、個人知識庫的段落）。
 * 可以用模型自己的知識補充，但要說明那是補充的；具體數字等不准編（提示詞 tutor.req，使用者可以在「AI 提示詞」修改）。
 */
import type { ChatMessage } from "./client";
import { type BodyRef, type RefSource, refList, whereOf } from "./body";
import { pt } from "./prompts";

export interface TutorTurn {
  role: "user" | "assistant";
  content: string;
  /** 使用者反白詢問時引用的段落 */
  quote?: string | null;
}

export interface TutorInput {
  title: string;
  body: string;
  refs: BodyRef[];
  source: RefSource;
  history: TutorTurn[];
  question: string;
  quote?: string | null;
  /** 個人知識庫的段落（kbPromptBlock 產生） */
  kb?: string;
  /** 模型的上下文長度（token）；null 表示線上服務、內文不截短 */
  ctx: number | null;
}

/** 保留最近幾則對話、每則最多幾個字 */
export const TUTOR_HISTORY = 10;
const TURN_CHARS = 1200;
/** 筆記內文最多用上下文的多少（1 字約當 1 token 估算；其餘留給相關筆記、對話紀錄與回答） */
const BODY_SHARE = 0.45;

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "…" : s);

/** 使用者那一輪送給模型的文字：有反白時先附上那段 */
export function userText(question: string, quote?: string | null): string {
  const q = question.trim();
  return (quote?.trim() ? pt("tutor.quote", { quote: quote.trim() }) : "") + (q || pt("tutor.explain"));
}

export function buildTutorPrompt(p: TutorInput): ChatMessage[] {
  const limit = p.ctx == null ? Infinity : Math.max(800, Math.floor(p.ctx * BODY_SHARE));
  const system =
    pt("tutor.system") +
    "\n\n" +
    pt("tutor.req") +
    "\n\n" +
    pt("tutor.note", { title: p.title.trim() || pt("p.untitled"), body: clip(p.body.trim(), limit) || pt("p.noBody") }) +
    (p.refs.length ? pt("body.refs", { where: whereOf(p.source), list: refList(p.refs) }) : "");
  const history: ChatMessage[] = p.history.slice(-TUTOR_HISTORY).map((t) => ({
    role: t.role,
    content: clip(t.role === "user" ? userText(t.content, t.quote) : t.content, TURN_CHARS),
  }));
  return [{ role: "system", content: system.trimEnd() }, ...history, { role: "user", content: (p.kb ?? "") + userText(p.question, p.quote) }];
}

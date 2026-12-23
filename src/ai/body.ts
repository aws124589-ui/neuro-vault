/**
 * 節點的 AI：依節點的標題、目前內文與參考節點（激活的節點；沒有時用相連的節點）
 * - 補齊內文（buildBodyPrompt）
 * - 回答關於這則筆記的問題（buildAskPrompt）
 * 結果只是預覽，使用者選擇覆蓋或加到內文才會寫入。
 */
import type { ChatMessage } from "./client";
import { pt } from "./prompts";

export interface BodyRef {
  /** 編號，例如 N-03 */
  label: string;
  title: string;
  body: string;
  /** 和這則筆記之間的關係說明（有連結時） */
  note?: string;
}

/** 參考節點的來源：使用者激活的節點、相連的節點，或沒有 */
export type RefSource = "active" | "linked" | "none";

/** 參考筆記的清單（書僮也用） */
export function refList(refs: BodyRef[]): string {
  return refs
    .map((r) => {
      const b = r.body.replace(/\s+/g, " ").trim().slice(0, 500);
      return `${r.label}｜${r.title}｜${b || pt("p.noBody")}${r.note ? pt("body.relNote", { note: r.note }) : ""}`;
    })
    .join("\n");
}
export const whereOf = (source: RefSource) => pt(source === "active" ? "body.where.active" : "body.where.linked");

export function buildBodyPrompt(title: string, body: string, refs: BodyRef[], source: RefSource): ChatMessage[] {
  const cur = body.trim();
  const user =
    pt("body.title", { title: title.trim() || pt("p.untitled") }) +
    pt("body.current", { body: cur || pt("body.empty") }) +
    (refs.length ? pt("body.refs", { where: whereOf(source), list: refList(refs) }) : pt("body.noRefs")) +
    pt(cur ? "body.keep" : "body.write") +
    pt("body.req") +
    (refs.length ? pt("body.req.refs") : "") +
    pt("body.req.facts");
  return [
    { role: "system", content: pt("body.system") },
    { role: "user", content: user },
  ];
}

/** 關於這則筆記的提問：以筆記內文為主，參考筆記為輔；資料不足時要說明。 */
export function buildAskPrompt(title: string, body: string, refs: BodyRef[], source: RefSource, question: string): ChatMessage[] {
  const user =
    pt("body.title", { title: title.trim() || pt("p.untitled") }) +
    pt("ask.body", { body: body.trim() || pt("body.empty") }) +
    (refs.length ? pt("body.refs", { where: whereOf(source), list: refList(refs) }) : "") +
    pt("ask.question", { q: question.trim() }) +
    pt("ask.req");
  return [
    { role: "system", content: pt("ask.system") },
    { role: "user", content: user },
  ];
}

/** 整理模型的輸出：去掉思考區塊、Markdown 標記、前言與包住整段的引號。 */
export function cleanBody(text: string): string {
  let t = text.replace(/<think>[\s\S]*?<\/think>/g, "");
  t = t
    .split("\n")
    .map((l) =>
      l
        .replace(/^\s{0,3}#{1,6}\s+/, "")
        .replace(/^\s*[-*]\s+/, "・")
        .replace(/\*\*(.+?)\*\*/g, "$1"),
    )
    .join("\n");
  t = t.replace(/^\s*(以下是|好的[，,]?|內文[:：]|here(?:'s| is)\b|sure[,!]|content:)[^\n]*\n/i, "");
  t = t.trim().replace(/^[「"“](.*)[」"”]$/s, "$1");
  return t.replace(/\n{3,}/g, "\n\n").trim();
}

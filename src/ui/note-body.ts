/**
 * 筆記內文的顯示：Markdown 排版，內文出現其他節點的標題時變成可以點的參照（.nref）。
 * 側面板的閱讀區與筆記模式的書頁共用。內文仍然是純文字存檔，Markdown 只是顯示方式。
 */
import { type MentionTarget, mentionMatcher } from "../graph/mentions";
import { mdHtml } from "./markdown";

const escAttr = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** colorOf：參照節點的顯示顏色（已經依主題換算） */
export function noteHtml(text: string, targets: MentionTarget[], selfId: string | null, colorOf: (id: string) => string | undefined): string {
  const mm = mentionMatcher(targets, selfId);
  const marks = mm && {
    re: mm.re,
    html: (m: RegExpMatchArray) => {
      const id = mm.idOf(m[0]);
      return `<a class="nref" data-id="${escAttr(id)}" style="--c:${escAttr(colorOf(id) ?? "")}">${escAttr(m[0])}</a>`;
    },
  };
  return `<div class="md" data-raw>${mdHtml(text, marks ?? undefined, { highlight: true })}</div>`;
}

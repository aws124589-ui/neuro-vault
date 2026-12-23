/**
 * AI 區的「補齊內文」：依標題、目前內文與參考節點產生內文，逐字顯示預覽；
 * 使用者按「覆蓋內文」（已有內文時先確認）才寫入，可以復原。
 * 已有內文時模型會保留原本的事實、改寫補齊成完整的一段，所以只提供覆蓋（加在後面會重複）。
 */
import { type RefSource, buildBodyPrompt, cleanBody } from "../ai/body";
import { type BodyContext, BodyGenerator } from "./body-gen";
import { ask } from "./dialog";
import { $ } from "./dom";
import { t } from "../i18n";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export interface AiNodeHooks {
  /** 節點的標題、目前內文與參考節點 */
  context(nodeId: string): BodyContext | null;
  /** 寫入內文：replace 覆蓋、append 加在最後 */
  apply(nodeId: string, text: string, how: "replace" | "append"): void;
  /** 文件節點的檔案文字；讀不到時是 null */
  fileText(nodeId: string): Promise<string | null>;
}

let hooks: AiNodeHooks;
let gen: BodyGenerator;
let shownFor: string | null = null;

const SOURCE_TEXT: Record<RefSource, () => string> = { active: () => t("ai.src.active"), linked: () => t("ai.src.linked"), none: () => "" };

/** 參考資料的說明文字 */
export function refsText(cx: BodyContext): string {
  return cx.refs.length ? t("ai.refs", { src: SOURCE_TEXT[cx.source](), n: cx.refs.length }) : t("ai.refs.none");
}

/** 已有內文時先確認再覆蓋。回傳是否寫入。 */
export async function confirmReplace(body: string): Promise<boolean> {
  if (!body.trim()) return true;
  return ask({ title: t("ai.replace.title"), msg: t("ai.replace.msg"), ok: t("ai.replace.ok") });
}

export const aiBodyBusy = (nodeId: string) => !!gen.of(nodeId)?.busy;

/** 畫出「補齊內文」分頁 */
export function renderAiBody(nodeId: string, cx: BodyContext): void {
  shownFor = nodeId;
  const mine = gen.of(nodeId);
  let h =
    '<div class="az-row">' +
    (mine?.busy
      ? `<button type="button" class="ai-run" data-ab="stop">${t("ai.stop")}</button>`
      : `<button type="button" class="ai-run" data-ab="run">${t(mine ? "ai.body.regen" : cx.body.trim() ? "ai.body.complete" : "ai.body.generate")}</button>`) +
    `<span class="az-tip">${t("ai.body.tip")}</span></div>`;
  if (mine?.error) h += `<div class="ab-err">✘ ${esc(mine.error)}</div>`;
  if (mine && (mine.text || mine.busy)) {
    h += `<div class="ab-preview">${esc(mine.busy ? mine.text : cleanBody(mine.text)).replace(/\n/g, "<br>")}${mine.busy ? '<span class="qa-caret">▍</span>' : ""}</div>`;
    if (!mine.busy && mine.text.trim())
      h +=
        `<div class="ab-actions"><button type="button" data-ab="replace">${t("ai.replace")}</button><button type="button" class="no" data-ab="drop">${t("ai.discard")}</button></div>`;
  }
  $("aiBodyBox").innerHTML = h;
}

async function apply(nodeId: string) {
  const text = gen.result(nodeId);
  const cx = hooks.context(nodeId);
  if (!text || !cx) return;
  if (!(await confirmReplace(cx.body))) return;
  hooks.apply(nodeId, text, "replace");
  gen.drop();
}

/** 捨棄目前的預覽（增強補齊開始時呼叫） */
export function dropAiBody(): void {
  if (gen.state) gen.drop();
}

/** onChange：產生狀態改變時重畫 AI 區；onStart：開始產生時（讓增強補齊的預覽讓位） */
export function initAiBody(h: AiNodeHooks, onChange: () => void, onStart: () => void = () => {}): void {
  hooks = h;
  gen = new BodyGenerator(onChange);
  $("aiBodyBox").addEventListener("click", (e) => {
    const act = (e.target as Element).closest<HTMLElement>("[data-ab]")?.dataset.ab;
    if (!act || !shownFor) return;
    const id = shownFor;
    if (act === "run") {
      const cx = hooks.context(id);
      if (cx) onStart();
      if (cx) void gen.run(id, buildBodyPrompt(cx.title, cx.body, cx.refs, cx.source), "body");
    } else if (act === "stop") gen.stop();
    else if (act === "replace") void apply(id);
    else if (act === "drop") gen.drop();
  });
}

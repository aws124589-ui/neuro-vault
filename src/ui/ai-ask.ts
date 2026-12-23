/**
 * AI 區的「內文問答」：針對這則筆記提問，依內文與參考筆記回答（串流）。
 * 回答不保存；使用者可以複製，或加到內文最後（可以復原）。
 */
import { buildAskPrompt, cleanBody } from "../ai/body";
import type { AiNodeHooks } from "./ai-body";
import { BodyGenerator } from "./body-gen";
import { $ } from "./dom";
import { toast } from "./toast";
import { t } from "../i18n";
import { activeConfig } from "../ai/client";
import { isSealedNode } from "../data/types";
import { clip, filesBudget } from "../doc/file-text";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

let hooks: AiNodeHooks;
let gen: BodyGenerator;
let shownFor: string | null = null;
/** 目前回答對應的問題 */
let question = "";

export const aiAskBusy = (nodeId: string) => !!gen.of(nodeId)?.busy;

/** 畫出「內文問答」分頁（輸入框是固定的，只重畫回答區）；file：文件節點，內容不能改，不給「加到內文」 */
export function renderAiAsk(nodeId: string, file = false): void {
  if (shownFor !== nodeId) $<HTMLInputElement>("aiAskInput").value = "";
  shownFor = nodeId;
  const st = gen.of(nodeId);
  const btn = $("aiAskBtn");
  btn.textContent = t(st?.busy ? "ai.stop" : "common.ask");
  btn.dataset.stop = st?.busy ? "1" : "";
  let h = "";
  if (st) {
    h += `<div class="aa-q">${t("ai.ask.q")}${esc(question)}</div>`;
    if (st.error) h += `<div class="ab-err">✘ ${esc(st.error)}</div>`;
    if (st.text || st.busy)
      h += `<div class="ab-preview">${esc(st.busy ? st.text : cleanBody(st.text)).replace(/\n/g, "<br>")}${st.busy ? '<span class="qa-caret">▍</span>' : ""}</div>`;
    if (!st.busy && st.text.trim())
      h +=
        `<div class="ab-actions">${file ? "" : `<button type="button" data-aa="append">${t("ai.ask.append")}</button>`}<button type="button" class="no" data-aa="copy">${t("ai.ask.copy")}</button><button type="button" class="no" data-aa="drop">${t("ai.ask.clear")}</button></div>`;
  } else h = `<div class="az-tip">${t("ai.ask.tip")}</div>`;
  $("aiAskOut").innerHTML = h;
}

function send() {
  const id = shownFor;
  if (!id) return;
  if (gen.of(id)?.busy) return gen.stop();
  const q = $<HTMLInputElement>("aiAskInput").value.trim();
  if (!q) return $("aiAskInput").focus();
  const cx = hooks.context(id);
  if (!cx) return;
  question = q;
  if (!isSealedNode(cx)) return void gen.run(id, buildAskPrompt(cx.title, cx.body, cx.refs, cx.source, q), "ask");
  // 文件／對話節點：讀檔案或對話的文字當內文（太長時只取上下文放得下的部分）
  void hooks.fileText(id).then((text) => {
    if (!text?.trim()) return toast(t("ai.ask.noFile"));
    const body = clip(text, filesBudget(activeConfig().ctx));
    void gen.run(id, buildAskPrompt(cx.title, body, cx.refs, cx.source, q), "ask");
  });
}

export function initAiAsk(h: AiNodeHooks, onChange: () => void): void {
  hooks = h;
  gen = new BodyGenerator(onChange);
  $("aiAskBtn").addEventListener("click", send);
  $("aiAskInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      send();
    }
  });
  $("aiAskOut").addEventListener("click", async (e) => {
    const act = (e.target as Element).closest<HTMLElement>("[data-aa]")?.dataset.aa;
    const id = shownFor;
    if (!act || !id) return;
    const text = gen.result(id);
    if (act === "drop") return gen.drop();
    if (!text) return;
    if (act === "copy") {
      try {
        await navigator.clipboard.writeText(text);
        toast(t("ai.ask.copied", { n: text.length }));
      } catch {
        toast(t("common.copyFail"));
      }
    } else if (act === "append") {
      hooks.apply(id, `${t("ai.ask.q")}${question}\n${text}`, "append");
      gen.drop();
    }
  });
}

/**
 * 排除規則的「請 AI 幫我寫規則」：小對話視窗，使用者描述要排除什麼，AI 依規則格式寫出規則，可以複製。
 * 只做這件事：提示詞固定（ai/exclude-rules.ts），不相關的問題 AI 只回「很抱歉，我只能回答排除規則有關的問題」。
 * 對話不保存，關閉視窗就清掉。
 */
import { activeLabel, aiReady, cancel, isAborted } from "../ai/client";
import { askRules, parseRulesReply, ruleIssue, type RulesTurn, stripThink } from "../ai/exclude-rules";
import { $ } from "./dom";
import { toast } from "./toast";
import { t } from "../i18n";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

let turns: RulesTurn[] = [];
/** 正在回答：串流到目前的文字 */
let busy: { id: string; text: string } | null = null;
let error = "";
/** 目前的規則（管理視窗裡還沒儲存的也算） */
let current: () => string[] = () => [];

export const rulesAiOpen = () => $("raDlg").classList.contains("show");

export function openRulesAi(rules: () => string[]): void {
  if (!aiReady()) return toast(t("ra.noAi"));
  current = rules;
  $("raModel").textContent = activeLabel();
  $("raDlg").classList.add("show");
  render();
  $("raInput").focus();
}

export function closeRulesAi(): void {
  if (busy) void cancel(busy.id);
  busy = null;
  turns = [];
  error = "";
  $<HTMLTextAreaElement>("raInput").value = "";
  $("raDlg").classList.remove("show");
}

/** 一則 AI 回答：說明文字＋規則區塊（複製按鈕、不支援寫法的提醒） */
function answerHtml(reply: string, i: number, streaming: boolean): string {
  const { text, rules } = parseRulesReply(reply);
  // 說明裡用 `drafts/` 包起來的規則顯示成程式碼樣式
  let h = text ? `<p>${esc(text).replace(/`([^`\n]+)`/g, "<code>$1</code>").replace(/\n/g, "<br>")}</p>` : "";
  if (rules) {
    const issues = streaming ? [] : rules.map((r) => [r, ruleIssue(r)] as const).filter(([, x]) => x);
    h +=
      `<div class="ra-rules"><pre>${esc(rules.join("\n"))}</pre>` +
      (streaming ? "" : `<button type="button" class="st-btn" data-racopy="${i}">${t("ai.ask.copy")}</button>`) +
      `</div>` +
      (issues.length ? `<ul class="ra-warn">${issues.map(([r, x]) => `<li><code>${esc(r)}</code>${t(`ra.issue.${x!}`)}</li>`).join("")}</ul>` : "");
  }
  return h || (streaming ? "" : `<p>${esc(stripThink(reply))}</p>`);
}

function render(): void {
  let h = turns.length ? "" : `<div class="ra-tip">${t("ra.tip")}</div>`;
  turns.forEach((m, i) => {
    h += m.role === "user" ? `<div class="ra-q">${esc(m.content)}</div>` : `<div class="ra-a">${answerHtml(m.content, i, false)}</div>`;
  });
  if (busy) h += `<div class="ra-a">${answerHtml(busy.text, -1, true)}<span class="qa-caret">▍</span></div>`;
  if (error) h += `<div class="ab-err">✘ ${esc(error)}</div>`;
  const log = $("raLog");
  log.innerHTML = h;
  log.scrollTop = log.scrollHeight;
  const send = $("raSend");
  send.textContent = t(busy ? "ai.stop" : "ra.send");
}

async function send(): Promise<void> {
  if (busy) {
    void cancel(busy.id);
    return;
  }
  const box = $<HTMLTextAreaElement>("raInput");
  const q = box.value.trim();
  if (!q) return box.focus();
  box.value = "";
  error = "";
  turns.push({ role: "user", content: q });
  busy = { id: crypto.randomUUID(), text: "" };
  const me = busy;
  render();
  try {
    const reply = await askRules(turns, current(), (text) => {
      if (busy !== me) return;
      me.text = text;
      render();
    }, me.id);
    if (busy !== me) return;
    turns.push({ role: "assistant", content: reply });
  } catch (e) {
    if (busy !== me) return;
    // 中止時保留已經收到的部分
    if (isAborted(e) && me.text.trim()) turns.push({ role: "assistant", content: me.text });
    else if (!isAborted(e)) error = (e as Error).message;
  }
  busy = null;
  render();
}

export function initRulesAi(): void {
  $("raClose").addEventListener("click", closeRulesAi);
  $("raSend").addEventListener("click", () => void send());
  $("raInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void send();
    }
  });
  $("raLog").addEventListener("click", async (e) => {
    const i = (e.target as Element).closest<HTMLElement>("[data-racopy]")?.dataset.racopy;
    if (i == null) return;
    const rules = parseRulesReply(turns[Number(i)]?.content ?? "").rules;
    if (!rules) return;
    try {
      await navigator.clipboard.writeText(rules.join("\n"));
      toast(t("ra.copied", { n: rules.filter((r) => !r.startsWith("#")).length }));
    } catch {
      toast(t("common.copyFail"));
    }
  });
}

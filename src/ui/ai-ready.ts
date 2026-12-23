/**
 * 還沒設定 AI 模型時，各個 AI 功能共用的提示：說明＋「前往 AI 設定」按鈕。
 * 按鈕帶 data-open-ai，由 initAiReady 的全域點擊打開「設定 → AI 模型」（不用每個對話框各接一次）。
 */
import { aiOff, aiReady } from "../ai/client";
import { t } from "../i18n";
import { settings } from "../state/settings";

/** 「還沒設定 AI」或「AI 已關閉」的說明文字（提示訊息用） */
export const notReadyText = (): string => t(aiOff() ? "ai.off.notice" : "ai.notReady");

export const notReadyHtml = (): string =>
  `<div class="imp-warn ai-nr">${notReadyText()} <button type="button" class="ai-nr-go" data-open-ai>${t("ai.notReady.go")}</button></div>`;

/** 「更多」選單等處的說明後面加上「要先設定 AI 模型」（關閉 AI 時是「AI 已關閉」） */
export const needAiHint = (hint: string): string => (aiReady() ? hint : hint + t(aiOff() ? "more.aiOff" : "more.needAi"));

/** AI 從「沒設定」變成「可以用」（或反過來）時呼叫 fn */
export function onAiReadyChange(fn: (ready: boolean) => void): void {
  let was = aiReady();
  settings.subscribe(() => {
    const now = aiReady();
    if (now !== was) fn((was = now));
  });
}

export function initAiReady(openAiSettings: () => void): void {
  document.addEventListener("click", (e) => {
    if (!(e.target as Element).closest?.("[data-open-ai]")) return;
    // 提示所在的視窗先關掉（等同按 Esc），否則設定頁會開在它後面被擋住
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    openAiSettings();
  });
}

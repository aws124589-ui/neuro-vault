/**
 * 建圖強度（關閉／精簡／標準／積極）：對話與問答的「邊答邊建圖」共用同一個設定（settings.buildLevel）。
 * - 強度鈕的文字與選單；「關閉」就是取消勾選該面板的「邊答邊建圖」（不建立草稿），選其他強度會再勾回來
 * - 「積極」：回答完再請 AI 從回答補抽專有名詞（結果轉成標記行交給同一個解析器，會略過已有的筆記與草稿）
 */
import { BUILD_LEVELS, buildExtractPrompt, extractToTags, levelOf } from "../ai/chat";
import { chatJson } from "../ai/client";
import { type DraftNode, GraphStreamParser, type StreamEvent } from "../ai/graph-stream";
import type { QaContext } from "../app/graph-editor";
import { nodeLabel } from "../core/node-label";
import { t } from "../i18n";
import { settings } from "../state/settings";
import { openPopMenu } from "./pop-menu";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

const OFF_ICON = "○";

/** 強度鈕：顯示目前的強度；on = 邊答邊建圖有沒有勾（沒勾時顯示「關閉」） */
export function renderLevelButton(b: HTMLElement, on: boolean): void {
  const l = levelOf(settings.get().buildLevel);
  const label = on ? t(l.label) : t("chat.level.off");
  b.innerHTML = `${on ? l.icon : OFF_ICON} ${esc(label)}<small>▾</small>`;
  b.title = t("chat.level.title", { level: label });
  b.classList.toggle("off", !on);
}

/** 強度選單。toggle：這個面板的「邊答邊建圖」勾選框（選「關閉」時取消勾選，選其他強度時勾回來） */
export function openLevelMenu(anchor: HTMLElement, toggle: HTMLInputElement): void {
  const cur = settings.get().buildLevel;
  const setOn = (on: boolean) => {
    if (toggle.checked === on) return;
    toggle.checked = on;
    toggle.dispatchEvent(new Event("change"));
  };
  openPopMenu(anchor, [
    { sep: t("chat.level.head") },
    { icon: OFF_ICON, label: `${t("chat.level.off")} · ${t("chat.level.off.tip")}`, hint: toggle.checked ? undefined : "✓", run: () => setOn(false) },
    ...BUILD_LEVELS.map((l) => ({
      icon: l.icon,
      label: `${t(l.label)} · ${t(l.tip)}`,
      hint: toggle.checked && l.id === cur ? "✓" : undefined,
      run: () => {
        settings.set({ buildLevel: l.id });
        setOn(true);
      },
    })),
  ]);
}

/** 目前的強度要不要在回答完補抽名詞 */
export const wantsExtract = () => levelOf(settings.get().buildLevel).extract;

/** 「積極」的補抽：回傳要加成草稿的事件（節點、連結）。drafts：目前圖上的草稿標題，不重複建立 */
export async function extractEvents(answer: string, cx: QaContext, drafts: DraftNode[], requestId: string): Promise<StreamEvent[]> {
  const prompt = buildExtractPrompt(answer, cx.nodes.map((n) => ({ label: nodeLabel(n), title: n.title })), drafts.map((d) => d.title));
  // 輸出 JSON、要穩定：用「建議連結」的參數（預設低溫）
  const out = await chatJson(prompt, { requestId, feature: "suggest" });
  const parser = new GraphStreamParser({ nodes: cx.nodes.map((n) => ({ id: n.id, type: n.type, seq: n.seq, title: n.title })), linked: cx.linked, drafts });
  return [...parser.feed(extractToTags(out) + "\n"), ...parser.end()].filter((e) => e.type !== "text");
}

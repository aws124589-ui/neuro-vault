/**
 * 節點面板的 AI 區：把「補齊內文」「內文問答」「建議連結」整合在一個區塊，用分頁切換。
 * 建議連結的內容由 node-panel 畫在 #aiBox；這裡只負責分頁、顯示與提示標記。
 */
import { aiReady } from "../ai/client";
import { type AiNodeHooks, aiBodyBusy, dropAiBody, initAiBody, refsText, renderAiBody } from "./ai-body";
import { aiAskBusy, initAiAsk, renderAiAsk } from "./ai-ask";
import { aiBoostBusy, dropBoost, initBoost, renderBoost } from "./ai-boost";
import { $ } from "./dom";
import type { AiBoxView } from "./node-panel";
import { t } from "../i18n";
import { isCodeNode, isSealedNode } from "../data/types";

type AiTab = "body" | "ask" | "link";

export interface AiZoneHooks extends AiNodeHooks {
  /** 建議連結的狀態（用來在分頁上標出數量） */
  linkView(nodeId: string): AiBoxView | null;
}

let hooks: AiZoneHooks;
let tab: AiTab = "body";
let shownFor: string | null = null;

const PANES: Record<AiTab, string> = { body: "aiBodyPane", ask: "aiAskBox", link: "aiBox" };

/** 面板換到某個節點、或 AI 狀態改變時呼叫 */
export function renderAiZone(nodeId: string): void {
  shownFor = nodeId;
  const zone = $("aiZone");
  const cx = aiReady() ? hooks.context(nodeId) : null;
  if (!cx) {
    zone.style.display = "none";
    return;
  }
  zone.style.display = "block";
  // 程式碼節點：補齊內文會把程式碼改寫成文章；文件節點：內容就是檔案、不能改。兩種都只留內文問答與建議連結
  const tabs: AiTab[] = isCodeNode(cx) || isSealedNode(cx) ? ["ask", "link"] : ["body", "ask", "link"];
  if (!tabs.includes(tab)) tab = tabs[0];
  const link = hooks.linkView(nodeId);
  const n = link?.items?.length ?? 0;
  const mark: Record<AiTab, string> = {
    body: aiBodyBusy(nodeId) || aiBoostBusy(nodeId) ? '<i class="az-dot"></i>' : "",
    ask: aiAskBusy(nodeId) ? '<i class="az-dot"></i>' : "",
    link: link?.busy ? '<i class="az-dot"></i>' : n ? `<i class="az-n">${n}</i>` : "",
  };
  const names: Record<AiTab, string> = { body: t("az.body"), ask: t("az.ask"), link: t("az.link") };
  $("azTabs").innerHTML = tabs
    .map((k) => `<button type="button" data-az="${k}"${k === tab ? ' class="on"' : ""}>${names[k]}${mark[k]}</button>`)
    .join("");
  $("azRef").textContent = tab === "link" ? "" : refsText(cx);
  for (const k of Object.keys(PANES) as AiTab[]) $(PANES[k]).style.display = k === tab ? "block" : "none";
  if (tab === "body") {
    renderAiBody(nodeId, cx);
    renderBoost(nodeId);
  } else if (tab === "ask") renderAiAsk(nodeId, isSealedNode(cx));
}

export function initAiZone(h: AiZoneHooks): void {
  hooks = h;
  const refresh = () => shownFor && renderAiZone(shownFor);
  // 一般補齊與增強補齊一次只留一個預覽
  initAiBody(h, refresh, () => dropBoost());
  initBoost(h, refresh, () => dropAiBody());
  initAiAsk(h, refresh);
  $("azTabs").addEventListener("click", (e) => {
    const k = (e.target as Element).closest<HTMLElement>("[data-az]")?.dataset.az as AiTab | undefined;
    if (!k || k === tab) return;
    tab = k;
    refresh();
    if (k === "ask") $("aiAskInput").focus();
  });
}

/**
 * 說明導覽（「設定 → 說明」的「▶ 啟動說明頁」）：一步一步框出畫面上的區域並說明它的用途。
 * 清單驅動：STEPS 一筆一步（要框的元素、標題、說明、對應的說明 Q&A）；加一步只要加一筆並補上文字。
 * 框不到元素時（例如被隱藏）改在畫面中央顯示。←／→ 切換，Esc 結束。
 */
import { type Key, t } from "../i18n";
import { $ } from "./dom";
import { settings } from "../state/settings";

interface TourStep {
  /** 要框起來的元素；不給時在畫面中央顯示 */
  sel?: string;
  title: Key;
  body: Key;
  /** 「看詳細說明」打開的 Q&A 條目 */
  help?: string;
}

const STEPS: TourStep[] = [
  { title: "tour.s.welcome", body: "tour.b.welcome", help: "start.what" },
  { sel: "#btnAdd", title: "tour.s.add", body: "tour.b.add", help: "node.add" },
  { sel: ".toolbar .modes", title: "tour.s.modes", body: "tour.b.modes", help: "view.modes" },
  { sel: "#panel", title: "tour.s.panel", body: "tour.b.panel", help: "find.index" },
  { sel: "#tabs", title: "tour.s.tabs", body: "tour.b.tabs", help: "tab.what" },
  { sel: "#btnSearch", title: "tour.s.search", body: "tour.b.search", help: "find.search" },
  { sel: "#btnQa", title: "tour.s.qa", body: "tour.b.qa", help: "qa.what" },
  { sel: "#btnChat", title: "tour.s.chat", body: "tour.b.chat", help: "chat.what" },
  { sel: "#btnOverview", title: "tour.s.overview", body: "tour.b.overview", help: "find.overview" },
  { sel: "#btnZoom", title: "tour.s.zoom", body: "tour.b.zoom", help: "view.reset" },
  { sel: "#quickBar", title: "tour.s.quick", body: "tour.b.quick", help: "custom.quick" },
  { sel: "#btnMore", title: "tour.s.more", body: "tour.b.more", help: "doc.how" },
  { sel: "#btnSettings", title: "tour.s.settings", body: "tour.b.settings", help: "ai.setup" },
  { sel: "#btnAssist", title: "tour.s.assist", body: "tour.b.assist", help: "assist.what" },
  { title: "tour.s.done", body: "tour.b.done", help: "custom.help" },
];
export const TOUR_STEPS = STEPS.length;

let i = 0;
let openHelp: (id: string) => void = () => {};

export const tourOpen = () => $("tourBox").classList.contains("show");

export function startTour(): void {
  // 工具列收合時先展開，導覽才指得到按鈕
  if (settings.get().tbFold) settings.set({ tbFold: false });
  i = 0;
  $("tourBox").classList.add("show");
  render();
}

export function closeTour(): void {
  $("tourBox").classList.remove("show");
}

function go(d: number) {
  const n = i + d;
  if (n < 0) return;
  if (n >= STEPS.length) return closeTour();
  i = n;
  render();
}

/** 目標元素的範圍；看不到時回傳 null */
function rectOf(sel?: string): DOMRect | null {
  if (!sel) return null;
  const el = document.querySelector<HTMLElement>(sel);
  // 不用 offsetParent 判斷：固定定位的元素（側面板）沒有 offsetParent
  if (!el || getComputedStyle(el).visibility === "hidden") return null;
  const r = el.getBoundingClientRect();
  return r.width && r.height ? r : null;
}

function render() {
  const s = STEPS[i];
  const r = rectOf(s.sel);
  const spot = $("tourSpot");
  const card = $("tourCard");
  spot.hidden = !r;
  $("tourBox").classList.toggle("center", !r);
  card.innerHTML =
    `<div class="tour-n">${i + 1} / ${STEPS.length}</div>` +
    `<h4>${t(s.title)}</h4><p>${t(s.body)}</p>` +
    `<div class="tour-acts">` +
    (s.help ? `<button type="button" class="tour-more" data-tour="help">${t("tour.help")}</button>` : "") +
    `<span class="sp"></span>` +
    `<button type="button" data-tour="skip">${t("tour.skip")}</button>` +
    (i ? `<button type="button" data-tour="prev">${t("tour.prev")}</button>` : "") +
    `<button type="button" class="primary" data-tour="next">${t(i === STEPS.length - 1 ? "tour.finish" : "tour.next")}</button></div>`;
  card.style.left = card.style.top = "";
  if (!r) return;
  const pad = 6;
  Object.assign(spot.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
  // 卡片放在目標的上方（工具列在畫面下方）或下方，水平方向不超出畫面
  const cw = card.offsetWidth;
  const ch = card.offsetHeight;
  const below = r.bottom + 14 + ch < window.innerHeight;
  const above = r.top - 14 - ch > 0;
  let top = below && !(r.top > window.innerHeight / 2 && above) ? r.bottom + 14 : r.top - 14 - ch;
  let left = r.left + r.width / 2 - cw / 2;
  // 很高的目標（側面板）：放在它的左邊
  if (r.height > window.innerHeight * 0.5) {
    top = Math.max(16, r.top + 40);
    left = r.left - cw - 18;
  }
  card.style.left = `${Math.max(12, Math.min(window.innerWidth - cw - 12, left))}px`;
  card.style.top = `${Math.max(12, Math.min(window.innerHeight - ch - 12, top))}px`;
}

/** help：打開說明 Q&A 的某一條（結束導覽） */
export function initTour(help: (id: string) => void): void {
  openHelp = help;
  $("tourCard").addEventListener("click", (e) => {
    const a = (e.target as Element).closest<HTMLElement>("[data-tour]")?.dataset.tour;
    if (a === "next") go(1);
    else if (a === "prev") go(-1);
    else if (a === "skip") closeTour();
    else if (a === "help") {
      const id = STEPS[i].help;
      closeTour();
      if (id) openHelp(id);
    }
  });
  // 導覽中攔下鍵盤，不讓畫布的快捷鍵動作
  window.addEventListener(
    "keydown",
    (e) => {
      if (!tourOpen()) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      if (e.key === "Escape") closeTour();
      else if (e.key === "ArrowRight" || e.key === "Enter" || e.key === " ") go(1);
      else if (e.key === "ArrowLeft") go(-1);
    },
    true,
  );
  window.addEventListener("resize", () => tourOpen() && render());
}

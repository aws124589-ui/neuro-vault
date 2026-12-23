/**
 * 設定頁「AI 功能管理」：各種 AI 功能的設定集中在這裡，一個功能一個頁籤。
 * - 建議連結：編輯完節點後自動請 AI 建議連結
 * - 文件分析：概念數上限、PDF 轉圖片的頁數
 * - AI 自動處理的流程（演化資料、線索推理、補齊簡短內文）：參數的預設值，打開自動處理時照這組填好（auto/flows.ts 登記的流程都會自動多一個頁籤）
 * AI 模型（服務、位址、金鑰、併發）留在「AI 模型」頁。清單驅動：新增一個頁籤只要在 TABS 加一筆。
 */
import { FLOWS, clampParams, flowById } from "../auto/flows";
import { MAX_NODE_CHOICES, SCAN_PAGE_CHOICES } from "../ai/config";
import { settings } from "../state/settings";
import { type Key, t } from "../i18n";
import { registerSection } from "./settings-page";
import { paramInputs, readInputs, saveParams, savedParams } from "./flow-params";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

interface Tab {
  id: string;
  icon: string;
  label: Key;
  html(): string;
}

function patchAi(p: Partial<ReturnType<typeof settings.get>["ai"]>) {
  settings.set({ ai: { ...settings.get().ai, ...p } });
}

const TABS: Tab[] = [
  {
    id: "links",
    icon: "🔗",
    label: "aif.tab.links",
    html: () =>
      `<p class="st-desc">${t("aif.links.desc")}</p>` +
      `<label class="sm-row"><span><b>${t("aiset.auto")}</b><small>${t("aiset.auto.desc")}</small></span><input type="checkbox" data-aif="autoSuggest"${settings.get().ai.autoSuggest ? " checked" : ""}><i class="sw"></i></label>`,
  },
  {
    id: "doc",
    icon: "📄",
    label: "aif.tab.doc",
    html: () => {
      const s = settings.get().ai;
      return (
        `<p class="st-desc">${t("aif.doc.desc")}</p>` +
        `<div class="ai-f"><span>${t("aiset.maxN")}</span><select data-aif="maxNodes">${MAX_NODE_CHOICES.map((n) => `<option value="${n}"${n === s.maxNodes ? " selected" : ""}>${t("aiset.maxN.opt", { n })}${n === 24 ? t("aiset.recommended") : n > 30 ? t("aiset.maxN.long") : ""}</option>`).join("")}</select></div>` +
        `<div class="ai-f"><span>${t("aiset.scan")}</span><select data-aif="scanPages">${SCAN_PAGE_CHOICES.map((n) => `<option value="${n}"${n === s.scanPages ? " selected" : ""}>${n ? t("aiset.scan.opt", { n }) : t("aiset.scan.all")}</option>`).join("")}</select></div>` +
        `<div class="ai-note">${t("aiset.scan.note")}</div>`
      );
    },
  },
  // AI 自動處理的流程：一個流程一個頁籤
  ...FLOWS.map(
    (f): Tab => ({
      id: `flow:${f.id}`,
      icon: f.icon,
      label: f.label,
      html: () => {
        const v = savedParams(f);
        const basic = f.params.filter((p) => !p.advanced);
        const adv = f.params.filter((p) => p.advanced);
        return (
          `<p class="st-desc">${esc(t(f.desc))}</p>` +
          `<p class="st-desc aif-note">${t("aif.flow.note")}</p>` +
          `<div class="auto-params" data-flow="${f.id}">${paramInputs(basic, v)}</div>` +
          (adv.length
            ? `<h3 class="th-h">${esc(t(f.modes?.advanced ?? "aif.adv"))}</h3>${f.modes ? `<p class="st-desc">${esc(t(f.modes.desc))}</p>` : ""}` +
              `<div class="auto-params" data-flow="${f.id}">${paramInputs(adv, v)}</div>`
            : "") +
          `<div class="th-acts"><button type="button" class="st-btn" data-aif-reset="${f.id}">${t("aif.reset")}</button></div>`
        );
      },
    }),
  ),
];

const body = document.createElement("div");
body.className = "aif-wrap";
let tab = TABS[0].id;

function render() {
  const cur = TABS.find((x) => x.id === tab) ?? TABS[0];
  body.innerHTML =
    `<div class="pr-tabs" role="tablist">${TABS.map((x) => `<button type="button" role="tab" data-tab="${x.id}"${x.id === cur.id ? ' class="on"' : ""}>${x.icon} ${esc(t(x.label))}</button>`).join("")}</div>` +
    `<div class="aif-body">${cur.html()}</div>`;
}

export function initAiFeatures(): void {
  body.addEventListener("click", (e) => {
    const el = e.target as Element;
    const id = el.closest<HTMLElement>("[data-tab]")?.dataset.tab;
    if (id) {
      tab = id;
      return render();
    }
    const reset = el.closest<HTMLElement>("[data-aif-reset]")?.dataset.aifReset;
    const f = reset ? flowById(reset) : undefined;
    if (f) {
      saveParams(f, clampParams(f, {}));
      render();
    }
  });
  body.addEventListener("change", (e) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    const key = el.dataset.aif;
    if (key === "autoSuggest") patchAi({ autoSuggest: (el as HTMLInputElement).checked });
    else if (key === "maxNodes" || key === "scanPages") patchAi({ [key]: Number(el.value) });
    const box = el.closest<HTMLElement>("[data-flow]");
    const f = box ? flowById(box.dataset.flow!) : undefined;
    if (f) {
      saveParams(f, clampParams(f, { ...savedParams(f), ...readInputs(box!) }));
      // 數字超出範圍時改回夾住後的值
      render();
    }
  });
  registerSection({ id: "aifeat", order: 52, icon: "🧩", label: "set.sec.aifeat", desc: "set.sec.aifeat.desc", body, onShow: render });
}

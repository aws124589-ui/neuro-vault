/**
 * 工具列的自訂按鈕：放在「100%」與「更多」之間，數量 0–10 個（預設 2），每個按鈕可以指定一個功能。
 * 還沒指定的按鈕顯示「☆ 自訂N」，點一下就打開設定；右鍵點任何一個按鈕也可以更換功能。
 * 可以指定的功能由 main 傳進來（QuickAction）；設定存在 settings.quick。
 */
import { MAX_QUICK, type Settings, settings } from "../state/settings";
import { $ } from "./dom";
import { toast } from "./toast";
import { type Key, onLangChange, t as tr } from "../i18n";
import { AI_ACTIONS, type ActionId } from "../app/registry-ids";

export interface QuickAction {
  id: ActionId;
  icon: string;
  /** 名稱與分組都是字串 key（切換語言時跟著變） */
  label: Key;
  /** 在設定的下拉選單中的分組 */
  group: Key;
  run(): void;
  /** 目前能不能用（例如分頁鎖定時）；不給表示永遠可以 */
  enabled?(): boolean;
  /** false：不列在自訂按鈕的選單裡（例如只是其他視窗的子功能），AI 助手照樣能叫 */
  menu?: false;
}

let actions: QuickAction[] = [];
const find = (id: string | undefined) => actions.find((a) => a.id === id);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function renderBar(q: Settings["quick"]) {
  let h = "";
  const off = settings.get().aiOff;
  for (let i = 0; i < q.count; i++) {
    const a = find(q.slots[i]);
    // 關閉 AI 時，指定成 AI 功能的按鈕先不顯示（設定還在，打開 AI 就回來）
    if (a && off && AI_ACTIONS.includes(a.id)) continue;
    h += a
      ? `<button type="button" class="tbtn qbtn" data-slot="${i}" title="${esc(tr("qb.title", { label: tr(a.label), n: i + 1 }))}">${a.icon}<span class="lb">${esc(tr(a.label))}</span></button>`
      : `<button type="button" class="tbtn qbtn unset" data-slot="${i}" title="${tr("qb.unset.title")}">☆<span class="lb">${tr("qb.unset", { n: i + 1 })}</span></button>`;
  }
  $("quickBar").innerHTML = h;
}

function renderDialog(focusSlot?: number) {
  const q = settings.get().quick;
  const groups = [...new Set(actions.map((a) => a.group))];
  const options = (sel: string | undefined) =>
    `<option value="">${tr("qb.none")}</option>` +
    groups
      .map(
        (g) =>
          `<optgroup label="${esc(tr(g))}">` +
          actions
            .filter((a) => a.group === g && (a.menu !== false || a.id === sel))
            .map((a) => `<option value="${a.id}"${a.id === sel ? " selected" : ""}>${esc(tr(a.label))}</option>`)
            .join("") +
          "</optgroup>",
      )
      .join("");
  let h =
    `<div class="lm-sec"><div class="lm-label">${tr("qb.count")}</div>` +
    `<div class="lm-min"><select id="qbCount">${Array.from({ length: MAX_QUICK + 1 }, (_, i) => `<option value="${i}"${i === q.count ? " selected" : ""}>${tr("qb.countN", { n: i })}</option>`).join("")}</select></div></div>`;
  if (q.count) {
    h += `<div class="lm-sec"><div class="lm-label">${tr("qb.slots")}</div><div class="qb-slots">`;
    for (let i = 0; i < q.count; i++)
      h += `<label class="qb-slot"><span>${tr("qb.slot", { n: i + 1 })}</span><select data-slot="${i}">${options(q.slots[i])}</select></label>`;
    h += "</div></div>";
  }
  h += `<div class="qb-note">${tr("qb.note")}</div>`;
  $("qbBody").innerHTML = h;
  if (focusSlot != null) $("qbBody").querySelector<HTMLSelectElement>(`select[data-slot="${focusSlot}"]`)?.focus();
}

/** 依 id 找功能（說明 Q&A、AI 助手用） */
export const quickAction = (id: string): QuickAction | undefined => find(id);

/** 執行一個功能；目前不能用時提示並回傳 false */
export function runAction(id: string): boolean {
  const a = find(id);
  if (!a) return false;
  if (a.enabled && !a.enabled()) {
    toast(tr("qb.disabled", { name: tr(a.label) }));
    return false;
  }
  a.run();
  return true;
}

/** 設定頁切到「自訂按鈕」時：畫出內容；slot：要聚焦的按鈕 */
export function showQuickSettings(slot?: number): void {
  renderDialog(slot);
}

/** 打開設定頁的「自訂按鈕」（由 main 提供，避免互相引用） */
let openSettingsAt: (slot?: number) => void = () => {};

export function initQuickBar(list: QuickAction[], open: (slot?: number) => void): void {
  actions = list;
  openSettingsAt = open;
  const setSlot = (i: number, id: string) => {
    const slots = settings.get().quick.slots.slice();
    while (slots.length <= i) slots.push("");
    slots[i] = id;
    settings.set({ quick: { ...settings.get().quick, slots } });
  };
  $("quickBar").addEventListener("click", (e) => {
    const b = (e.target as Element).closest<HTMLElement>("[data-slot]");
    if (!b) return;
    const i = Number(b.dataset.slot);
    const a = find(settings.get().quick.slots[i]);
    if (!a) return openSettingsAt(i);
    runAction(a.id);
  });
  $("quickBar").addEventListener("contextmenu", (e) => {
    const b = (e.target as Element).closest<HTMLElement>("[data-slot]");
    if (!b) return;
    e.preventDefault();
    openSettingsAt(Number(b.dataset.slot));
  });
  $("qbBody").addEventListener("change", (e) => {
    const t = e.target as HTMLSelectElement;
    if (t.id === "qbCount") {
      settings.set({ quick: { ...settings.get().quick, count: Number(t.value) } });
      renderDialog();
    } else if (t.dataset.slot) setSlot(Number(t.dataset.slot), t.value);
  });
  let last: Settings["quick"] | null = null;
  let lastOff = settings.get().aiOff;
  settings.subscribe((s) => {
    if (s.quick === last && s.aiOff === lastOff) return;
    last = s.quick;
    lastOff = s.aiOff;
    renderBar(s.quick);
  });
  renderBar(settings.get().quick);
  onLangChange(() => renderBar(settings.get().quick));
}

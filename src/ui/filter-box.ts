/**
 * 篩選（工具列「100%」右邊的按鈕）：依條件找出這個分頁的節點，選取成多選（和右鍵框選一樣），
 * 再用畫面上方的批量工具列操作。條件在程式開著的期間保留，下次打開還在。
 * 條件的比對在 overview-rows.ts 的 matchCond（有測試）。
 */
import { col } from "../canvas/colors";
import { type Key, onLangChange, t } from "../i18n";
import { isLight } from "../theme/apply";
import { $ } from "./dom";
import { type OverviewCond, type OverviewRow, NO_COND, condOn, matchCond } from "./overview-rows";
import { toast } from "./toast";

export interface FilterHooks {
  /** 目前分頁的節點 */
  rows(): OverviewRow[];
  picked(): string[];
  setPicked(ids: string[]): void;
  /** 選好之後把視角移到這些節點 */
  focus(ids: string[]): void;
}

let hooks: FilterHooks;
let cond: OverviewCond = { ...NO_COND };

export const filterOpen = () => $("filterBox").classList.contains("show");

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const TRI: [string, Key][] = [
  ["", "ov.c.any"],
  ["yes", "ov.c.yes"],
  ["no", "ov.c.no"],
];
const KINDS: [string, Key][] = [
  ["", "ov.c.any"],
  ["note", "ov.c.note"],
  ["code", "ov.c.code"],
  ["file", "ov.c.file"],
  ["chat", "ov.c.chat"],
];
const PREFIX: Record<string, string> = { note: "N-", code: "C-", file: "D-", chat: "T-" };
const opts = (list: [string, Key][], cur: string) => list.map(([v, k]) => `<option value="${v}"${v === cur ? " selected" : ""}>${t(k)}</option>`).join("");
const num = (k: keyof OverviewCond) => `<input type="number" min="0" data-c="${k}" value="${cond[k] ?? ""}">`;
const day = (ms: number | null) => {
  if (ms == null) return "";
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function matches(): OverviewRow[] {
  return condOn(cond) ? matchCond(hooks.rows(), cond) : [];
}

/** 整個面板（打開、清除、換類型時重畫；打字時只更新數量，避免游標跳掉） */
function render() {
  const rows = hooks.rows();
  const hues = [...new Set(rows.map((r) => r.hue))];
  const light = isLight();
  $("filterBox").innerHTML =
    `<div class="flt-head"><span>${t("flt.title")}</span><button type="button" class="xbtn" data-f="close">✕</button></div>` +
    `<div class="flt-body">` +
    `<label class="flt-wide">${t("flt.q")}<input type="text" data-c="q" value="${esc(cond.q)}" placeholder="${t("flt.q.ph")}" autocomplete="off" spellcheck="false"></label>` +
    `<label>${t("ov.c.kind")}<select data-c="kind">${opts(KINDS, cond.kind)}</select></label>` +
    `<label title="${t("flt.seq.title")}">${t("flt.seq")}<i class="flt-pre">${PREFIX[cond.kind] ?? "#"}</i>${num("seqMin")}–${num("seqMax")}</label>` +
    `<label title="${t("ov.c.deg.title")}">${t("ov.c.deg")}${num("degMin")}–${num("degMax")}</label>` +
    `<label>${t("ov.c.len")}${num("lenMin")}–${num("lenMax")}</label>` +
    `<span class="flt-hues flt-wide">${t("ov.c.color")}<button type="button" data-hue=""${cond.hue ? "" : ' class="on"'}>${t("ov.c.any")}</button>` +
    hues.map((h) => `<button type="button" class="flt-hue${h === cond.hue ? " on" : ""}" data-hue="${h}" style="--c:${col(h, light)}"></button>`).join("") +
    `</span>` +
    `<label>${t("ov.c.by")}<select data-c="by">${opts(
      [
        ["", "ov.c.any"],
        ["human", "ov.c.human"],
        ["ai", "ov.c.ai"],
      ],
      cond.by,
    )}</select></label>` +
    `<label>${t("ov.c.pinned")}<select data-c="pinned">${opts(TRI, cond.pinned)}</select></label>` +
    `<label>${t("ov.c.cites")}<select data-c="cites">${opts(TRI, cond.cites)}</select></label>` +
    `<label>${t("ov.c.active")}<select data-c="active">${opts(TRI, cond.active)}</select></label>` +
    `<label class="flt-wide">${t("ov.c.date")}<input type="date" data-c="from" value="${day(cond.from)}">–<input type="date" data-c="to" value="${day(cond.to)}"></label>` +
    `</div><div class="flt-foot"><span id="fltCount"></span><span class="sp"></span>` +
    `<button type="button" data-f="clear">${t("ov.c.clear")}</button>` +
    `<button type="button" data-f="add" title="${t("flt.add.title")}">${t("flt.add")}</button>` +
    `<button type="button" class="primary" data-f="pick">${t("flt.pick")}</button></div>`;
  renderCount();
}

function renderCount() {
  const n = matches().length;
  $("fltCount").textContent = condOn(cond) ? t("flt.count", { n, total: hooks.rows().length }) : t("flt.noCond");
  document.querySelectorAll<HTMLButtonElement>('#filterBox [data-f="pick"], #filterBox [data-f="add"]').forEach((b) => (b.disabled = !n));
  $("btnFilter").classList.toggle("on", filterOpen() || condOn(cond));
}

function read(el: HTMLInputElement | HTMLSelectElement) {
  const k = el.dataset.c as keyof OverviewCond;
  const v = el.value.trim();
  if (k === "q") cond = { ...cond, q: el.value };
  else if (k === "from" || k === "to") cond = { ...cond, [k]: v ? new Date(`${v}T${k === "from" ? "00:00:00" : "23:59:59.999"}`).getTime() : null };
  else if (k.endsWith("Min") || k.endsWith("Max")) cond = { ...cond, [k]: v === "" || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.floor(Number(v))) };
  else cond = { ...cond, [k]: v } as OverviewCond;
}

/** 選取符合的節點；add：加進目前的多選 */
function pick(add: boolean) {
  const ids = matches().map((r) => r.id);
  if (!ids.length) return;
  const cur = add ? hooks.picked() : [];
  const next = [...cur, ...ids.filter((id) => !cur.includes(id))];
  hooks.setPicked(next);
  closeFilter();
  hooks.focus(ids);
  toast(t("msg.picked", { n: next.length }));
}

export function openFilter(): void {
  const box = $("filterBox");
  render();
  box.classList.add("show");
  // 貼著按鈕往上開
  const r = $("btnFilter").getBoundingClientRect();
  box.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - box.offsetWidth - 8))}px`;
  box.style.bottom = `${window.innerHeight - r.top + 8}px`;
  renderCount();
  box.querySelector<HTMLInputElement>('[data-c="q"]')?.focus();
}

export function closeFilter(): void {
  $("filterBox").classList.remove("show");
  renderCount();
}

/** 分頁內容改變（換分頁、刪除、復原）時更新數量與顏色清單 */
export function refreshFilter(): void {
  if (filterOpen()) render();
}

export function initFilter(h: FilterHooks): void {
  hooks = h;
  const box = $("filterBox");
  $("btnFilter").addEventListener("click", () => (filterOpen() ? closeFilter() : openFilter()));
  const onInput = (e: Event) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    if (!el.dataset.c) return;
    read(el);
    // 換類型時編號前面的前綴跟著換
    if (el.dataset.c === "kind") render();
    else renderCount();
  };
  box.addEventListener("input", onInput);
  box.addEventListener("change", onInput);
  box.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") pick(false);
  });
  box.addEventListener("click", (e) => {
    const el = (e.target as Element).closest<HTMLElement>("[data-hue],[data-f]");
    if (!el) return;
    if (el.dataset.hue != null) {
      cond = { ...cond, hue: el.dataset.hue };
      box.querySelectorAll<HTMLElement>("[data-hue]").forEach((b) => b.classList.toggle("on", b.dataset.hue === cond.hue));
      return renderCount();
    }
    switch (el.dataset.f) {
      case "close":
        return closeFilter();
      case "clear":
        cond = { ...NO_COND };
        return render();
      case "pick":
        return pick(false);
      case "add":
        return pick(true);
    }
  });
  // 點面板與按鈕以外的地方關閉
  document.addEventListener("mousedown", (e) => {
    if (filterOpen() && !(e.target as Element).closest("#filterBox, #btnFilter")) closeFilter();
  });
  onLangChange(refreshFilter);
}

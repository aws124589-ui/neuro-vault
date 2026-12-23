/**
 * 設定頁的「說明」分類：分類做成頁籤，一次看一類；搜尋時跨所有分類列出結果。
 * 有對應功能的條目下方有按鈕：功能（action:）關掉設定頁再執行；設定分類（set:）切到那一類。
 * openSettings("help", 條目 id) 會切到那條所在的頁籤並展開它（AI 助手的「依據」用）。
 */
import { type HelpItem, type HelpRef, helpDoc, helpHtml, searchHelp } from "../help";
import { onLangChange, t } from "../i18n";
import { isSectionId } from "../app/registry-ids";
import { quickAction, runAction } from "./quick-bar";
import { closeSettings, openSettings, registerSection, sectionInfo } from "./settings-page";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

const body = document.createElement("div");
body.className = "hp";
body.innerHTML = `<div class="hp-tour"><button type="button" class="st-btn hp-tour-btn"></button></div><input type="search" class="hp-q"><div class="pr-tabs hp-tabs" role="tablist"></div><div class="hp-list"></div>`;
const input = body.querySelector<HTMLInputElement>(".hp-q")!;
const tabs = body.querySelector<HTMLElement>(".hp-tabs")!;
const list = body.querySelector<HTMLElement>(".hp-list")!;
const tourBtn = body.querySelector<HTMLButtonElement>(".hp-tour-btn")!;
/** 目前看的分類 */
let cat = "";

/** 條目對應功能的按鈕（AI 助手也用同一種按鈕） */
export function refButton(r: HelpRef): string {
  if (r.kind === "action") {
    const a = quickAction(r.id);
    return a ? `<button type="button" class="st-btn hp-go" data-act="${r.id}">▶ ${a.icon} ${esc(t(a.label))}</button>` : "";
  }
  if (r.id === "help") return "";
  const s = sectionInfo(r.id);
  return s ? `<button type="button" class="st-btn hp-go" data-set="${r.id}">${t("help.goSet", { name: `${s.icon} ${t(s.label)}` })}</button>` : "";
}

/** 一條 Q&A（可以展開；AI 助手沒有設定 AI 時也用它） */
export function helpItemHtml(it: HelpItem, open = false): string {
  const btns = it.refs.map(refButton).join("");
  return (
    `<details class="hp-item" data-id="${it.id}"${open ? " open" : ""}><summary>${esc(it.q)}</summary>` +
    `<div class="hp-a">${helpHtml(it.a)}${btns ? `<div class="hp-acts">${btns}</div>` : ""}</div></details>`
  );
}

function render(openId?: string) {
  const q = input.value.trim();
  tabs.hidden = !!q;
  if (q) {
    const found = searchHelp(q);
    list.innerHTML = found.length
      ? `<p class="hp-count">${t("help.found", { n: found.length })}</p>` + found.map((it, i) => helpItemHtml(it, i === 0)).join("")
      : `<p class="hp-count">${t("help.none", { q: esc(q) })}</p>`;
    return;
  }
  const cats = helpDoc();
  const cur = cats.find((c) => c.id === cat) ?? cats[0];
  cat = cur.id;
  tabs.innerHTML = cats
    .map((c) => `<button type="button" role="tab" data-cat="${c.id}"${c.id === cat ? ' class="on"' : ""}>${esc(c.title)}</button>`)
    .join("");
  list.innerHTML = cur.items.map((it) => helpItemHtml(it, it.id === openId)).join("");
}

/** 一個按鈕被按下：執行功能或切到設定分類（說明頁與 AI 助手共用） */
export function runRef(b: HTMLElement): void {
  const set = b.dataset.set;
  if (set && isSectionId(set)) return openSettings(set);
  const act = b.dataset.act;
  if (act) {
    closeSettings();
    runAction(act);
  }
}

function show(arg?: unknown) {
  const id = typeof arg === "string" ? arg : "";
  const it = id ? helpDoc().flatMap((c) => c.items).find((x) => x.id === id) : undefined;
  if (it) {
    input.value = "";
    cat = it.cat;
  }
  render(it?.id);
  if (it) list.querySelector(`[data-id="${CSS.escape(it.id)}"]`)?.scrollIntoView({ block: "start" });
  else input.focus();
}

/** startTour：開始導覽（由 main 提供，先關掉設定頁） */
export function initHelpSettings(startTour: () => void): void {
  tourBtn.addEventListener("click", startTour);
  input.addEventListener("input", () => render());
  tabs.addEventListener("click", (e) => {
    const c = (e.target as Element).closest<HTMLElement>("[data-cat]")?.dataset.cat;
    if (!c) return;
    cat = c;
    render();
  });
  list.addEventListener("click", (e) => {
    const b = (e.target as Element).closest<HTMLElement>(".hp-go");
    if (b) runRef(b);
  });
  registerSection({ id: "help", order: 90, icon: "❓", label: "set.sec.help", desc: "set.sec.help.desc", body, onShow: show });
  const ph = () => {
    input.placeholder = t("help.search.ph");
    tourBtn.textContent = t("help.tour");
    tourBtn.title = t("help.tour.title");
  };
  onLangChange(() => {
    ph();
    render();
  });
  ph();
}

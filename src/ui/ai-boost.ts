/**
 * AI 區「補齊內文」底下的「增強補齊」：
 * 出題 → 逐題回答 → 使用者勾選要用的回答 → 整理成大綱接在原本內文後面 → 預覽 → 覆蓋內文（可以復原）。
 * 一次處理一個節點；換到別的節點再回來，進度還在。題目與回答不存檔。
 */
import { type BoostItem, clampBoost, composeBoosted, usableItems } from "../ai/boost";
import { answerAll, askQuestions, mergeOutline } from "../ai/boost-run";
import { cancel, isAborted } from "../ai/client";
import { parallelLimit } from "../ai/config";
import { settings } from "../state/settings";
import { type AiNodeHooks, confirmReplace } from "./ai-body";
import { $ } from "./dom";
import { t } from "../i18n";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const br = (s: string) => esc(s).replace(/\n/g, "<br>");

type Phase = "q" | "a" | "pick" | "merge" | "done";
interface Item extends BoostItem {
  /** 已經回答完（不論有沒有答案） */
  done: boolean;
}
let st: { nodeId: string; phase: Phase; items: Item[]; body: string; text: string; error?: string; reqs: Set<string>; stop: boolean } | null = null;

let hooks: AiNodeHooks;
let onChange: () => void;
/** 開始增強補齊時通知（讓一般補齊的預覽讓位） */
let onStart: () => void;
let shownFor: string | null = null;

const busy = () => !!st && (st.phase === "q" || st.phase === "a" || st.phase === "merge");
export const aiBoostBusy = (nodeId: string) => st?.nodeId === nodeId && busy();

const opts = () => {
  const s = st!;
  return {
    request: () => {
      const id = crypto.randomUUID();
      s.reqs.add(id);
      return id;
    },
    parallel: parallelLimit(settings.get().ai),
    stopped: () => s.stop || st !== s,
  };
};

/** 捨棄（一般補齊開始時也呼叫） */
export function dropBoost(): void {
  if (!st) return;
  stopBoost();
  st = null;
  onChange();
}

function stopBoost() {
  if (!st) return;
  st.stop = true;
  for (const id of st.reqs) void cancel(id);
  st.reqs.clear();
}

async function start(nodeId: string) {
  const cx = hooks.context(nodeId);
  if (!cx || busy()) return;
  onStart();
  dropBoost();
  const n = settings.get().boost;
  const s: NonNullable<typeof st> = { nodeId, phase: "q", items: [], body: cx.body, text: "", reqs: new Set(), stop: false };
  st = s;
  onChange();
  try {
    const qs = await askQuestions(cx, n, opts());
    if (st !== s) return;
    s.items = qs.map((q) => ({ q, a: null, on: true, done: false }));
    s.phase = "a";
    onChange();
    await answerAll(cx, qs, opts(), (i, a) => {
      if (st !== s) return;
      s.items[i].a = a;
      s.items[i].done = true;
      s.items[i].on = !!a;
      onChange();
    });
  } catch (e) {
    if (st !== s) return;
    if (!isAborted(e)) s.error = (e as Error).message;
    // 還沒出題就停止或失敗：沒有東西可以看
    if (!s.items.length && !s.error) return dropBoost();
  }
  if (st !== s) return;
  s.phase = "pick";
  s.stop = false;
  s.reqs.clear();
  onChange();
}

async function merge() {
  const s = st;
  if (!s || s.phase !== "pick") return;
  const cx = hooks.context(s.nodeId);
  if (!cx) return;
  // 用現在的內文（回答期間使用者可能改過）
  s.body = cx.body;
  s.phase = "merge";
  s.text = "";
  s.error = undefined;
  s.stop = false;
  onChange();
  let outline = "";
  let frame = 0;
  try {
    s.text = await mergeOutline(cx, s.items, opts(), (p) => {
      if (st !== s) return;
      outline += p;
      s.text = composeBoosted(s.body, outline);
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          onChange();
        });
    });
    if (st !== s) return;
    s.phase = "done";
  } catch (e) {
    if (st !== s) return;
    if (!isAborted(e)) s.error = (e as Error).message;
    s.phase = "pick";
  }
  s.reqs.clear();
  s.stop = false;
  onChange();
}

async function apply() {
  const s = st;
  if (!s || s.phase !== "done" || !s.text.trim()) return;
  const cx = hooks.context(s.nodeId);
  if (!cx || !(await confirmReplace(cx.body))) return;
  hooks.apply(s.nodeId, s.text, "replace");
  dropBoost();
}

function itemsHtml(s: NonNullable<typeof st>): string {
  const pick = s.phase === "pick";
  return (
    '<ol class="bo-list">' +
    s.items
      .map((it, i) => {
        const mark = !it.done ? `<span class="bo-wait">${t(pick ? "boost.st.stopped" : "boost.st.wait")}</span>` : it.a ? "" : `<span class="bo-none">${t("boost.st.none")}</span>`;
        const box = pick && it.a ? `<input type="checkbox" data-bi="${i}"${it.on ? " checked" : ""}> ` : "";
        return (
          `<li class="${it.a && !it.on ? "off" : ""}"><label class="bo-q">${box}<span>${esc(it.q)}</span>${mark}</label>` +
          (it.a ? `<div class="bo-a">${br(it.a)}</div>` : "") +
          `</li>`
        );
      })
      .join("") +
    "</ol>"
  );
}

/** 畫在「補齊內文」分頁的下半部 */
export function renderBoost(nodeId: string): void {
  shownFor = nodeId;
  const mine = st?.nodeId === nodeId ? st : null;
  const other = !!st && !mine && busy();
  const n = settings.get().boost;
  let h =
    `<div class="az-row bo-row"><span class="bo-name">${t("boost.title")}</span>` +
    `<label class="bo-lv" title="${esc(t("boost.levelTitle"))}">${t("boost.level")} <input id="boostN" type="number" min="1" max="10" value="${n}"${busy() ? " disabled" : ""}></label>` +
    (mine && busy()
      ? `<button type="button" class="ai-run" data-bo="stop">${t("ai.stop")}</button>`
      : `<button type="button" class="ai-run" data-bo="run"${other ? " disabled" : ""}>${t(mine ? "boost.rerun" : "boost.run")}</button>`) +
    `</div>`;
  if (!mine) h += `<div class="az-tip bo-tip">${t(other ? "boost.other" : "boost.tip", { n, calls: n + 2 })}</div>`;
  else {
    if (mine.error) h += `<div class="ab-err">✘ ${esc(mine.error)}</div>`;
    if (mine.phase === "q") h += `<div class="az-tip bo-tip">${t("boost.asking")}<span class="qa-caret">▍</span></div>`;
    if (mine.phase === "a") h += `<div class="az-tip bo-tip">${t("boost.answering", { i: mine.items.filter((x) => x.done).length, n: mine.items.length })}</div>`;
    if (mine.phase === "pick") h += `<div class="az-tip bo-tip">${t("boost.pick")}</div>`;
    if (mine.items.length && (mine.phase === "a" || mine.phase === "pick")) h += itemsHtml(mine);
    if (mine.phase === "pick") {
      const k = usableItems(mine.items).length;
      h +=
        `<div class="ab-actions"><button type="button" data-bo="merge"${k ? "" : " disabled"}>${t("boost.merge", { n: k })}</button>` +
        `<button type="button" class="no" data-bo="drop">${t("ai.discard")}</button></div>`;
    }
    if (mine.phase === "merge" || mine.phase === "done") {
      h += `<div class="az-tip bo-tip">${t(mine.phase === "merge" ? "boost.merging" : "boost.done")}</div>`;
      h += `<div class="ab-preview">${br(mine.text || mine.body)}${mine.phase === "merge" ? '<span class="qa-caret">▍</span>' : ""}</div>`;
    }
    if (mine.phase === "done")
      h +=
        `<div class="ab-actions"><button type="button" data-bo="apply">${t("ai.replace")}</button>` +
        `<button type="button" class="no" data-bo="back">${t("boost.back")}</button>` +
        `<button type="button" class="no" data-bo="drop">${t("ai.discard")}</button></div>`;
  }
  $("aiBoostBox").innerHTML = h;
}

export function initBoost(h: AiNodeHooks, change: () => void, started: () => void): void {
  hooks = h;
  onChange = change;
  onStart = started;
  const box = $("aiBoostBox");
  box.addEventListener("click", (e) => {
    const act = (e.target as Element).closest<HTMLElement>("[data-bo]")?.dataset.bo;
    if (!act || !shownFor) return;
    if (act === "run") void start(shownFor);
    else if (act === "stop") stopBoost();
    else if (act === "merge") void merge();
    else if (act === "apply") void apply();
    else if (act === "drop") dropBoost();
    else if (act === "back" && st) {
      st.phase = "pick";
      onChange();
    }
  });
  box.addEventListener("change", (e) => {
    const el = e.target as HTMLInputElement;
    if (el.id === "boostN") {
      const v = clampBoost(el.value);
      el.value = String(v);
      settings.set({ boost: v });
      onChange();
    } else if (el.dataset.bi && st?.phase === "pick") {
      const it = st.items[Number(el.dataset.bi)];
      if (it) it.on = el.checked;
      onChange();
    }
  });
}

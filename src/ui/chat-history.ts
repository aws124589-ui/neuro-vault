/**
 * 對話頁左側的對話紀錄清單：這個分頁保存的對話，可以打開繼續、改名、刪除。
 * 紀錄存在知識庫裡（規格 §2.8）；問答不保存。
 */
import { sourceName } from "../io/chat-import";
import * as api from "../data/api";
import type { ChatSummary } from "../data/types";
import { lang, t } from "../i18n";
import { settings } from "../state/settings";
import { ask } from "./dialog";
import { $ } from "./dom";
import { toast } from "./toast";

/** 從其他 AI 搬來的對話：標題前面標出來源 */
const origin = (o: string) => {
  const name = sourceName(o) ?? (o === "paste" ? t("cim.paste") : null);
  return name ? `<i class="ch-h-src">${esc(name)}</i>` : "";
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export interface HistoryHooks {
  tabId(): string;
  /** 目前打開的對話 */
  current(): string | null;
  open(id: string): void;
  /** 對話被刪掉了（如果是目前的對話，對話頁要重新開始） */
  deleted(id: string): void;
  /** 用 AI 把這段對話整理成節點（對話搬家第 2 批） */
  organize(id: string): void;
}

let hooks: HistoryHooks;
let items: ChatSummary[] = [];

/** 日期格式（toLocale…String 每次都重建格式器，上千段對話時很慢）：換語言才重建 */
let fmt: { lang: string; time: Intl.DateTimeFormat; date: Intl.DateTimeFormat } | null = null;

function when(ms: number): string {
  const l = lang();
  if (fmt?.lang !== l) fmt = { lang: l, time: new Intl.DateTimeFormat(l, { hour: "2-digit", minute: "2-digit" }), date: new Intl.DateTimeFormat(l, { month: "numeric", day: "numeric" }) };
  const d = new Date(ms);
  const sameDay = d.toDateString() === new Date().toDateString();
  return (sameDay ? fmt.time : fmt.date).format(d);
}

function render() {
  const cur = hooks.current();
  const off = settings.get().saveChats ? "" : `<div class="ch-h-off">${t("chat.hist.off")}</div>`;
  $("chatHist").innerHTML =
    off +
    (items.length
      ? items
          .map(
            (c) =>
              `<div class="ch-h-item${c.id === cur ? " on" : ""}" data-id="${c.id}" title="${esc(c.title)}">` +
              `<b>${origin(c.origin)}${esc(c.title || t("chat.hist.untitled"))}</b>` +
              `<small>${when(c.updated_at)} · ${t("chat.hist.count", { n: c.count })}</small>` +
              `<span class="ch-h-acts"><button type="button" data-org title="${t("chat.hist.organize")}">🧩</button><button type="button" data-ren title="${t("chat.hist.rename")}">✎</button>` +
              `<button type="button" data-del title="${t("chat.hist.delete")}">✕</button></span></div>`,
          )
          .join("")
      : `<div class="ch-h-empty">${t("chat.hist.empty")}</div>`);
}

/** 重新讀取這個分頁的對話清單 */
export async function refreshHistory(): Promise<void> {
  try {
    items = await api.chats.list(hooks.tabId());
  } catch {
    items = [];
  }
  render();
}

/** 只重畫（例如目前的對話換了） */
export const renderHistory = () => render();

function startRename(item: HTMLElement) {
  const id = item.dataset.id!;
  const b = item.querySelector("b")!;
  const input = document.createElement("input");
  input.className = "ch-h-name";
  input.maxLength = 60;
  input.value = items.find((c) => c.id === id)?.title ?? "";
  b.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = async (save: boolean) => {
    if (done) return;
    done = true;
    if (save && input.value.trim()) await api.chats.rename(id, input.value.trim()).catch((e: Error) => toast(e.message));
    await refreshHistory();
  };
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") void finish(true);
    else if (e.key === "Escape") void finish(false);
  });
  input.addEventListener("blur", () => void finish(true));
}

async function remove(id: string) {
  const c = items.find((x) => x.id === id);
  const ok = await ask({ title: t("chat.hist.delete"), msg: t("chat.hist.delete.msg", { name: c?.title || t("chat.hist.untitled") }), ok: t("chat.hist.delete.ok"), danger: true });
  if (!ok) return;
  try {
    await api.chats.remove(id);
    hooks.deleted(id);
  } catch (e) {
    toast((e as Error).message);
  }
  await refreshHistory();
}

export function initChatHistory(h: HistoryHooks): void {
  hooks = h;
  $("chatHist").addEventListener("click", (e) => {
    const el = e.target as Element;
    const item = el.closest<HTMLElement>(".ch-h-item");
    if (!item || el.closest("input")) return;
    if (el.closest("[data-org]")) hooks.organize(item.dataset.id!);
    else if (el.closest("[data-ren]")) startRename(item);
    else if (el.closest("[data-del]")) void remove(item.dataset.id!);
    else hooks.open(item.dataset.id!);
  });
}

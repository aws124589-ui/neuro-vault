/**
 * 原始對話（唯讀）：對話節點雙擊、出處或附件裡的對話來源都打開這裡，專心閱讀一段對話紀錄（規格 §2.7、§2.8）。
 * 依時間列出每則訊息（AI 的回答顯示 Markdown），可以在這段對話裡搜尋、上下跳到符合的訊息；
 * 要接著聊時按「在對話頁打開」。不能編輯，也不會呼叫 AI。
 */
import * as api from "../data/api";
import type { Chat, ChatMessage } from "../data/types";
import { sourceName } from "../io/chat-import";
import { lang, t as tr } from "../i18n";
import { $ } from "./dom";
import { mdHtml } from "./markdown";
import { toast } from "./toast";

export interface ChatViewerHooks {
  /** 在對話頁打開（接著聊）：切到對話所在的分頁 */
  continueChat(tabId: string, chatId: string, seq: number | null): void;
}

let hooks: ChatViewerHooks;
let chat: Chat | null = null;
let msgs: ChatMessage[] = [];
let query = "";
/** 符合搜尋的訊息（data-seq），以及目前跳到第幾個 */
let hits: number[] = [];
let at = -1;
/** 每次打開遞增，慢的讀取結果不覆蓋新打開的 */
let ticket = 0;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const locale = () => (lang() === "en" ? "en-US" : "zh-TW");
const stamp = (ms: number) => new Date(ms).toLocaleString(locale(), { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

export const chatViewerOpen = () => $("cvDlg").classList.contains("show");

export async function openChatViewer(chatId: string, seq: number | null = null): Promise<void> {
  const my = ++ticket;
  query = "";
  $<HTMLInputElement>("cvFilter").value = "";
  $("cvDlg").classList.add("show");
  $("cvTitle").textContent = tr("cv.loading");
  $("cvMeta").textContent = "";
  $("cvList").innerHTML = "";
  try {
    const [c, m] = await Promise.all([api.chats.get(chatId), api.chats.messages(chatId)]);
    if (my !== ticket) return;
    chat = c;
    msgs = m;
  } catch {
    if (my !== ticket) return;
    chat = null;
    msgs = [];
  }
  render();
  if (seq != null) jumpTo(seq, true);
}

export function closeChatViewer(): void {
  ticket++;
  $("cvDlg").classList.remove("show");
}

function msgHtml(m: ChatMessage): string {
  const me = m.role === "user";
  const who = me ? tr("cv.you") : m.ai_model ? `AI · ${esc(m.ai_model)}` : "AI";
  const body = me ? esc(m.content).replace(/\n/g, "<br>") : `<div class="md">${mdHtml(m.content)}</div>`;
  const files = m.files.length ? `<div class="cv-files">📎 ${m.files.map((f) => esc(f.name)).join(tr("common.listSep"))}</div>` : "";
  return (
    `<div class="cv-item ${me ? "me" : "ai"}" data-seq="${m.seq}">` +
    `<div class="cv-who">${who}<span>#${m.seq} · ${stamp(m.created_at)}</span></div>` +
    `<div class="ch-msg ${me ? "me" : "ai"}">${files}${body}</div></div>`
  );
}

function render() {
  const list = $("cvList");
  $("cvGo").hidden = !chat;
  if (!chat) {
    $("cvTitle").textContent = tr("cv.gone.title");
    $("cvMeta").textContent = "";
    list.innerHTML = `<div class="cv-empty">${tr("cv.gone")}</div>`;
    updateHits();
    return;
  }
  $("cvTitle").textContent = chat.title || tr("chat.hist.untitled");
  const src = sourceName(chat.origin);
  $("cvMeta").textContent = [src, tr("cv.count", { n: msgs.length }), stamp(chat.created_at).slice(0, 10)].filter(Boolean).join(" · ");
  list.innerHTML = msgs.length ? msgs.map(msgHtml).join("") : `<div class="cv-empty">${tr("cv.empty")}</div>`;
  applyQuery();
}

/** 把畫面上的文字裡符合的字標亮（只動文字節點，不會碰到 HTML 結構） */
function mark(root: HTMLElement, q: string) {
  const lower = q.toLowerCase();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  for (const node of texts) {
    const s = node.data;
    let i = s.toLowerCase().indexOf(lower);
    if (i < 0) continue;
    const frag = document.createDocumentFragment();
    let last = 0;
    while (i >= 0) {
      frag.append(s.slice(last, i));
      const m = document.createElement("mark");
      m.textContent = s.slice(i, i + q.length);
      frag.append(m);
      last = i + q.length;
      i = s.toLowerCase().indexOf(lower, last);
    }
    frag.append(s.slice(last));
    node.replaceWith(frag);
  }
}

function applyQuery() {
  const q = query.trim();
  const list = $("cvList");
  // 重新畫一次訊息（清掉上次的標亮）
  if (list.querySelector("mark")) list.innerHTML = msgs.map(msgHtml).join("");
  hits = [];
  at = -1;
  if (q) {
    for (const el of list.querySelectorAll<HTMLElement>(".cv-item")) {
      const box = el.querySelector<HTMLElement>(".ch-msg")!;
      if (!box.textContent?.toLowerCase().includes(q.toLowerCase())) continue;
      mark(box, q);
      hits.push(Number(el.dataset.seq));
    }
  }
  updateHits();
  if (hits.length) step(1);
}

function updateHits() {
  const q = query.trim();
  $("cvHits").textContent = q ? (hits.length ? `${at + 1} / ${hits.length}` : tr("cv.noHit")) : "";
  for (const b of ["cvPrev", "cvNext"]) $<HTMLButtonElement>(b).disabled = hits.length < 2;
}

function step(d: 1 | -1) {
  if (!hits.length) return;
  at = (at + d + hits.length) % hits.length;
  updateHits();
  jumpTo(hits[at], false);
}

function jumpTo(seq: number, flash: boolean) {
  const el = $("cvList").querySelector<HTMLElement>(`.cv-item[data-seq="${seq}"]`);
  if (!el) return void (flash && toast(tr("chat.msgGone", { n: seq })));
  el.scrollIntoView({ block: flash ? "center" : "nearest" });
  for (const x of $("cvList").querySelectorAll(".cv-item.cur")) x.classList.remove("cur");
  el.classList.add("cur");
  if (flash) {
    const box = el.querySelector(".ch-msg")!;
    box.classList.add("flash");
    setTimeout(() => box.classList.remove("flash"), 1800);
  }
}

export function initChatViewer(h: ChatViewerHooks): void {
  hooks = h;
  $("cvClose").addEventListener("click", closeChatViewer);
  $("cvDlg").addEventListener("mousedown", (e) => {
    if (e.target === e.currentTarget) closeChatViewer();
  });
  $("cvGo").addEventListener("click", () => {
    if (!chat) return;
    const cur = $("cvList").querySelector<HTMLElement>(".cv-item.cur");
    const { tab_id, id } = chat;
    closeChatViewer();
    hooks.continueChat(tab_id, id, cur ? Number(cur.dataset.seq) : null);
  });
  let timer = 0;
  $("cvFilter").addEventListener("input", (e) => {
    clearTimeout(timer);
    const v = (e.target as HTMLInputElement).value;
    timer = window.setTimeout(() => {
      query = v;
      applyQuery();
    }, 200);
  });
  $("cvFilter").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      const v = (e.target as HTMLInputElement).value;
      if (v !== query) {
        clearTimeout(timer);
        query = v;
        return applyQuery();
      }
      step(e.shiftKey ? -1 : 1);
    }
  });
  $("cvPrev").addEventListener("click", () => step(-1));
  $("cvNext").addEventListener("click", () => step(1));
}

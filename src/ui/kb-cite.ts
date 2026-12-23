/**
 * 問答、對話、AI 助手共用：回答前查個人知識庫（RAG 檢索增強），回答後列出用到的段落與出處，
 * 可以「拉進分頁」成為節點（檔案的段落會掛上那個檔案與頁碼當出處），或開啟原檔／跳回原本的節點。
 */
import { kbQuery, kbReady } from "../ai/client";
import { KB_K, type KbUse } from "../ai/kb-config";
import { editInlineNumber } from "./inline-num";
import { type KbPassage, passageSource, toPassages } from "../ai/kb-context";
import * as api from "../data/api";
import { t } from "../i18n";
import { settings } from "../state/settings";
import { kbRows } from "./kb";
import { toast } from "./toast";

export interface KbCiteHooks {
  /** 把段落加進目前的分頁成為節點（分頁鎖定時回傳 null） */
  pull(p: KbPassage): Promise<string | null>;
  /** 跳到來源節點 */
  goto(tabId: string, nodeId: string): Promise<void>;
}

let hooks: KbCiteHooks | null = null;
export function initKbCite(h: KbCiteHooks): void {
  hooks = h;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** 畫面上的段落：按鈕用 key 找回來 */
const shown = new Map<string, KbPassage>();
const keyOf = (p: KbPassage) => `${p.entry_id}:${p.seq}`;

/** 這個功能要不要查：設定開著、選好嵌入模型、知識庫有內容 */
/** 個人知識庫設定好、有內容（各功能要不要用另外看 kb.use） */
export const kbAvailable = (): boolean => settings.get().kb.enabled && kbReady() && kbRows().length > 0;
export const kbOn = (use: KbUse): boolean => kbAvailable() && settings.get().kb.use[use];

/**
 * 輸入區的「📚 也查個人知識庫（最多 k 段）」：勾選框開關這個功能要不要查（和設定的「用在哪裡」同一個開關），
 * 段數點一下可以改（1～100）；知識庫沒設定好時是空字串。事件由 bindKbScope 處理。
 */
export function kbScopeHtml(use: "qa" | "chat" | "tutor"): string {
  if (!kbAvailable()) return "";
  const s = settings.get().kb;
  const on = s.use[use];
  return (
    `<span class="sc-kb${on ? "" : " off"}"><label title="${t(`kb.scope.${use}.title`)}"><input type="checkbox" class="sc-kbon"${on ? " checked" : ""}>${t("kb.scope.chat")}</label>` +
    `<span class="sc-kmax">${t("kb.scope.chat.k", { k: `<button type="button" class="sc-k" title="${t("kb.scope.k.title")}">${s.k}</button>` })}</span></span>`
  );
}

/** kbScopeHtml 所在區塊的事件：勾選、改段數；改完呼叫 rerender */
export function bindKbScope(host: HTMLElement, use: "qa" | "chat" | "tutor", rerender: () => void): void {
  host.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>(".sc-k");
    if (!btn) return;
    editInlineNumber(btn, {
      ...KB_K,
      value: settings.get().kb.k,
      save: (k) => settings.set({ kb: { ...settings.get().kb, k } }),
      done: rerender,
    });
  });
  host.addEventListener("change", (e) => {
    const el = e.target as HTMLInputElement;
    if (!el.classList.contains("sc-kbon")) return;
    const kb = settings.get().kb;
    settings.set({ kb: { ...kb, use: { ...kb.use, [use]: el.checked } } });
    rerender();
  });
}

/** 回答前查個人知識庫。失敗時提示並當作沒有（不擋住回答）。一份長文件最多取 2 段 */
export async function kbFor(use: KbUse, text: string): Promise<KbPassage[]> {
  if (!kbOn(use) || !text.trim()) return [];
  try {
    return toPassages(await kbQuery(text.slice(0, 2000), settings.get().kb.k, 2));
  } catch (e) {
    toast(t("kb.e.query", { err: (e as Error).message }));
    return [];
  }
}

function itemHtml(p: KbPassage): string {
  shown.set(keyOf(p), p);
  const k = esc(keyOf(p));
  const snippet = p.body.length > 160 ? p.body.slice(0, 160) + "…" : p.body;
  const open = p.source_kind === "file" ? t("kb.src.openFile") : p.source_node_id ? t("kb.src.goto") : "";
  return (
    `<div class="kb-src-i"><div class="kb-src-h"><b>📚 ${esc(passageSource(p))}</b><em>${Math.round(p.score * 100)}%</em></div>` +
    `<p>${esc(snippet)}</p><div class="kb-src-a">` +
    `<button type="button" data-kb-pull="${k}" title="${t("kb.src.pull.title")}">${t("kb.src.pull")}</button>` +
    (open ? `<button type="button" data-kb-open="${k}">${open}</button>` : "") +
    `</div></div>`
  );
}

/**
 * 回答下面的「個人知識庫」出處：列出回答引用的段落（cited，用 kbCited 從還沒換成出處文字的回答算出來）；
 * 一段都沒引用時收起來，寫明參考了幾段。passages 是空的時候不顯示。
 */
export function kbSourcesHtml(cited: KbPassage[], passages: KbPassage[]): string {
  if (!passages.length) return "";
  if (cited.length) return `<div class="kb-src"><span class="field-label">${t("kb.src.head")}</span>${cited.map(itemHtml).join("")}</div>`;
  return `<details class="kb-src"><summary>${t("kb.src.unused", { n: passages.length })}</summary>${passages.map(itemHtml).join("")}</details>`;
}

/** 出處按鈕的點擊；處理了回傳 true */
export function kbSourceClick(target: Element): boolean {
  const pull = target.closest<HTMLElement>("[data-kb-pull]")?.dataset.kbPull;
  const open = target.closest<HTMLElement>("[data-kb-open]")?.dataset.kbOpen;
  const p = shown.get(pull ?? open ?? "");
  if (!p || !hooks) return !!(pull || open);
  if (pull) void hooks.pull(p).catch((e: Error) => toast(e.message));
  else if (p.source_kind === "file") void api.kb.openFile(p.entry_id).catch((e: Error) => toast(e.message));
  else if (p.source_tab_id && p.source_node_id) void hooks.goto(p.source_tab_id, p.source_node_id).catch((e: Error) => toast(e.message));
  return true;
}

/** 拉進分頁時節點的內容：標題用出處（檔名＋頁碼），檔案的段落掛上原檔當出處 */
export function passageNode(p: KbPassage): { title: string; body: string; file?: { path: string; name: string; loc_kind: "page" | "slide" | "sheet" | "none"; n: number | null; end: number | null } } {
  const s = p.span;
  return {
    title: passageSource(p).slice(0, 60),
    body: p.body,
    file:
      p.source_kind === "file" && p.source_uri
        ? { path: p.source_uri, name: p.title, loc_kind: s ? s.kind : "none", n: s ? s.from : null, end: s ? s.to : null }
        : undefined,
  };
}

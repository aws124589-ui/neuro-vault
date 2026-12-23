/**
 * 側面板的節點區：顯示與編輯選取的節點。
 * 只負責畫面；實際的修改透過 actions 交給編輯器處理。
 */
import { codeView } from "./code-hl";
import { NODE_COLORS, col, nodeColor } from "../canvas/colors";
import type { GNode } from "../graph/model";
import { type MentionTarget, findMentions } from "../graph/mentions";
import { isLight } from "../theme/apply";
import { isChatNode, isCodeNode, isFileNode, isSealedNode } from "../data/types";
import { nodeLabel } from "../core/node-label";
import { STATUSES, statusKey, statusOf } from "../core/problem";
import { renderAiZone } from "./ai-zone";
import { noteHtml } from "./note-body";
import { $ } from "./dom";
import { toast } from "./toast";
import { sfx } from "./sound";
import { t } from "../i18n";

export interface NodePanelActions {
  setTitle(id: string, title: string): void;
  setBody(id: string, body: string): void;
  setColor(id: string, color: string): void;
  /** 問題、解法的狀態；null 是預設狀態 */
  setStatus(id: string, status: string | null): void;
  toggleEdit(id: string): void;
  togglePin(id: string): void;
  toggleActive(id: string): void;
  isActive(id: string): boolean;
  linkFrom(id: string): void;
  remove(id: string): void;
  back(): void;
  /** 點了內文裡的參照連結 */
  goto(id: string): void;
  addDoc(nodeId: string, raw: string): void;
  removeDoc(attachmentId: string): void;
  openDoc(attachmentId: string): void;
  /** 節點的附件（依順序） */
  docsOf(nodeId: string): DocView[];
  /** 可以被參照的節點（同分頁的所有節點） */
  mentionTargets(): (MentionTarget & { color: string })[];
  /** AI 建議連結的狀態；AI 還沒設定時回傳 null（不顯示區塊） */
  aiBox(nodeId: string): AiBoxView | null;
  aiSuggest(nodeId: string): void;
  aiAccept(nodeId: string, targetIds: string[]): void;
  aiDismiss(nodeId: string, targetId: string): void;
  /** 節點的出處 */
  citesOf(nodeId: string): CiteView[];
  openCite(citeId: string): void;
  /**
   * 個人知識庫（RAG 檢索增強）：這個節點的狀態。none 還沒寫入、saved 已寫入、stale 寫入後內容又改過、
   * blocked 受密碼保護的分頁（不能寫入）、file 文件節點（之後用匯入檔案）、off 沒有開啟個人知識庫（設定頁的總開關）
   */
  kbState(nodeId: string): "none" | "saved" | "stale" | "blocked" | "file" | "off";
  kbWrite(nodeId: string): void;
  /** 對話總覽節點的路徑（對話整理）；不是時回傳 null */
  chatPath(nodeId: string): { steps: number; on: boolean } | null;
  toggleChatPath(nodeId: string): void;
  /** 對話節點對應的對話 id（不是對話節點、或對話已經刪除時是 null） */
  chatOf(nodeId: string): string | null;
  /** 打開對話節點的原始對話（唯讀） */
  openChatNode(nodeId: string): void;
}

export interface CiteView {
  id: string;
  /** 來源名稱 */
  title: string;
  /** 位置，例如 p.3–7 */
  loc: string;
  icon: string;
  byAi: boolean;
  /** 原文摘錄（可能是空字串） */
  quote: string;
}

export interface AiBoxView {
  busy: boolean;
  /** null 表示還沒分析過 */
  items: { id: string; title: string; color: string; reason: string; confidence: number | null }[] | null;
}

/** 面板上顯示的一筆附件 */
export interface DocView {
  id: string;
  label: string;
  /** 位置文字，例如 p.3、1:30 */
  loc: string;
  icon: string;
  /** 滑鼠停留時顯示的完整路徑 */
  hint: string;
}

const pad2 = (n: number) => String(n).padStart(2, "0");
function fmtDate(ts: number) {
  const d = new Date(ts);
  return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

let current: GNode | undefined;
let actions: NodePanelActions;

/** 依選取狀態更新面板。n 為 undefined 表示沒有選取。 */
export function renderNodePanel(n: GNode | undefined, editing: boolean): void {
  current = n;
  const panel = $("panel");
  panel.classList.toggle("has-sel", !!n);
  if (!n) {
    $("panelId").textContent = "—";
    return;
  }
  const title = $<HTMLInputElement>("noteTitle");
  const body = $<HTMLTextAreaElement>("noteBody");
  $("panelId").textContent = nodeLabel(n.data);
  // 使用者正在輸入時不要覆蓋，避免游標跳動
  if (document.activeElement !== title) title.value = n.data.title;
  if (document.activeElement !== body) body.value = n.data.body;
  title.readOnly = body.readOnly = !editing;
  // 離開編輯時把焦點移開，免得唯讀欄位還留著反白
  if (!editing && (document.activeElement === title || document.activeElement === body)) (document.activeElement as HTMLElement).blur();
  panel.classList.toggle("readonly", !editing);
  // 文件節點：內容就是檔案本身，不能編輯
  const file = isFileNode(n.data);
  panel.classList.toggle("is-file", file);
  // 程式碼節點：等寬字型、不套用內文參照
  const code = isCodeNode(n.data);
  panel.classList.toggle("is-code", code);
  // 對話節點：內容是那段對話紀錄，也不能編輯
  const chat = isChatNode(n.data);
  panel.classList.toggle("is-chat", chat);
  if (file || chat) body.readOnly = true;
  $("metaCreated").textContent = fmtDate(n.data.created_at);
  $("metaLinks").textContent = String(n.deg);
  const edit = $("btnEditThis");
  edit.textContent = t(editing ? "panel.done" : "panel.edit");
  edit.classList.toggle("done", editing);
  const pin = $("btnPin");
  pin.textContent = t(n.data.pinned ? "panel.unpin" : "panel.pin");
  pin.classList.toggle("on", n.data.pinned);
  const act = $("btnActive");
  const on = actions.isActive(n.data.id);
  act.textContent = t(on ? "panel.deactivate" : "panel.activate");
  act.classList.toggle("on", on);
  renderKb(n.data.id);
  renderColors(n);
  renderStatus(n);
  if (editing && !file && !chat) renderMentions(n.data.id, code ? "" : body.value);
  else renderBodyView(n);
  renderDocs(n.data.id, editing);
  renderAiZone(n.data.id);
  renderAiBox(n.data.id);
  renderCites(n.data.id);
  renderChatPath(n.data.id);
}

/** 「寫入個人知識庫」按鈕：依節點的狀態換文字；受保護的分頁停用，文件節點與沒有開啟個人知識庫時不顯示 */
export function renderKb(nodeId: string): void {
  const b = $<HTMLButtonElement>("btnKb");
  const st = actions.kbState(nodeId);
  b.hidden = st === "file" || st === "off";
  b.disabled = st === "blocked";
  b.className = st;
  b.textContent = t(({ none: "panel.kb", saved: "panel.kb.saved", stale: "panel.kb.stale", blocked: "panel.kb", file: "panel.kb", off: "panel.kb" } as const)[st]);
  b.title = t(({ none: "panel.kb.title", saved: "panel.kb.saved.title", stale: "panel.kb.stale.title", blocked: "panel.kb.blocked", file: "panel.kb.title", off: "panel.kb.title" } as const)[st]);
}

function renderChatPath(nodeId: string) {
  const p = actions.chatPath(nodeId);
  const bar = $("chatPathBar");
  bar.style.display = p ? "" : "none";
  bar.innerHTML = p
    ? `<button type="button" class="cp-btn${p.on ? " on" : ""}">${t(p.on ? "panel.chatPath.off" : "panel.chatPath.on", { n: p.steps })}</button><span>${t("panel.chatPath.tip")}</span>`
    : "";
}

function renderCites(nodeId: string) {
  const cites = actions.citesOf(nodeId);
  $("citeBox").style.display = cites.length ? "block" : "none";
  $("citeList").innerHTML = cites
    .map(
      (c) =>
        `<div class="doc"><span class="di">${c.icon}</span>` +
        `<a class="dl" data-cite="${c.id}" title="${t("panel.cite.open")}">${esc(c.title)}${c.loc ? ` <em>${esc(c.loc)}</em>` : ""}</a>` +
        (c.byAi ? `<span class="cite-ai" title="${t("panel.cite.ai")}">AI</span>` : "") +
        (c.quote ? `<div class="cite-quote" data-cite="${c.id}" title="${t("panel.cite.quote")}">${t("common.quote", { s: esc(c.quote) })}</div>` : "") +
        "</div>",
    )
    .join("");
}

function renderAiBox(nodeId: string) {
  const box = $("aiBox");
  const v = actions.aiBox(nodeId);
  if (!v) return;
  const light = isLight();
  let h = `<div class="az-row"><button type="button" class="ai-run" data-ai="run"${v.busy ? " disabled" : ""}>${t(v.busy ? "ai.link.busy" : "ai.link.run")}</button><span class="az-tip">${t("ai.link.tip")}</span></div>`;
  if (v.items?.length) {
    h += v.items
      .map(
        (s) =>
          `<div class="ai-sug"><a class="nref" data-id="${s.id}" style="--c:${col(s.color, light)}">${esc(s.title)}</a>` +
          `<small>${esc(s.reason)}${s.confidence != null ? ` · ${Math.round(s.confidence * 100)}%` : ""}</small>` +
          `<button type="button" data-ai="ok" data-id="${s.id}">${t("ai.link.add")}</button>` +
          `<button type="button" class="no" data-ai="no" data-id="${s.id}">✕</button></div>`,
      )
      .join("");
    if (v.items.length > 1) h += `<button type="button" class="ai-all" data-ai="all">${t("ai.link.all")}</button>`;
  } else if (v.items) h += `<div class="ai-none">${t("ai.link.none")}</div>`;
  box.innerHTML = h;
}

function colorMap(): Map<string, string> {
  const light = isLight();
  return new Map(actions.mentionTargets().map((t) => [t.id, col(t.color, light)]));
}

/** 閱讀狀態：內文中其他節點的標題變成可以點的連結。 */
function renderBodyView(n: GNode) {
  const text = n.data.body;
  const view = $("bodyView");
  if (isFileNode(n.data)) {
    const d = actions.docsOf(n.data.id)[0];
    view.innerHTML =
      `<div class="bv-file"><b>📄 ${t("panel.file.head")}</b><span>${t("panel.file.tip")}</span>` +
      (d ? `<a class="dl" data-id="${d.id}" title="${esc(d.hint)}">${d.icon} ${esc(d.hint || d.label)}</a>` : `<em>${t("panel.file.missing")}</em>`) +
      "</div>";
    return;
  }
  if (isChatNode(n.data)) {
    const ok = !!actions.chatOf(n.data.id);
    view.innerHTML =
      `<div class="bv-file"><b>💬 ${t("panel.chatNode.head")}</b><span>${t("panel.chatNode.tip")}</span>` +
      (ok ? `<a class="dl" data-chatnode="1">📖 ${t("panel.chatNode.open")}</a>` : `<em>${t("panel.chatNode.missing")}</em>`) +
      "</div>";
    return;
  }
  if (!text.trim()) {
    view.innerHTML = `<span class="bv-empty">${t("panel.body.empty")}</span>`;
    return;
  }
  if (isCodeNode(n.data)) {
    view.innerHTML = codeView(text);
    return;
  }
  const colors = colorMap();
  view.innerHTML = noteHtml(text, actions.mentionTargets(), n.data.id, (id) => colors.get(id));
}

/** 編輯狀態：在內文下方列出提到的節點。 */
function renderMentions(selfId: string, text: string) {
  const colors = colorMap();
  const titles = new Map(actions.mentionTargets().map((t) => [t.id, t.title]));
  const seen = new Set<string>();
  const chips: string[] = [];
  for (const h of findMentions(text, actions.mentionTargets(), selfId)) {
    if (seen.has(h.id)) continue;
    seen.add(h.id);
    chips.push(`<a class="nref chip" data-id="${h.id}" style="--c:${colors.get(h.id)}">${esc(titles.get(h.id) ?? h.text)}</a>`);
  }
  $("mentions").innerHTML = chips.length ? `<span>${t("panel.mentions")}</span>` + chips.join("") : "";
}

function renderDocs(nodeId: string, editing: boolean) {
  const docs = actions.docsOf(nodeId);
  if (!docs.length) {
    $("docList").innerHTML = editing ? "" : `<div class="doc-empty">${t("panel.docs.none")}</div>`;
    return;
  }
  $("docList").innerHTML = docs
    .map(
      (d) =>
        `<div class="doc"><span class="di">${d.icon}</span>` +
        `<a class="dl" data-id="${d.id}" title="${esc(d.hint)}">${esc(d.label)}${d.loc ? ` <em>${esc(d.loc)}</em>` : ""}</a>` +
        `<button type="button" class="dx" data-id="${d.id}" title="${t("common.remove")}">✕</button></div>`,
    )
    .join("");
}

function renderColors(n: GNode) {
  const cur = nodeColor(n.data).toLowerCase();
  const light = isLight();
  $("colorRow").querySelector(".cswatch")!.innerHTML = NODE_COLORS.map(
    (c) => `<button type="button" class="csw${c === cur ? " on" : ""}" data-c="${c}" style="--c:${col(c, light)}" title="${c}"></button>`,
  ).join("");
  $<HTMLInputElement>("colorCustom").value = cur;
  $("colorRow").classList.toggle("custom-on", !NODE_COLORS.includes(cur));
}

/** 問題、解法的狀態按鈕（其他類型不顯示） */
function renderStatus(n: GNode) {
  const opts = STATUSES[n.data.type];
  const row = $("statusRow");
  row.classList.toggle("on", !!opts);
  if (!opts) return;
  const cur = statusOf(n.data);
  row.querySelector(".st-opts")!.innerHTML = opts
    .map((s) => `<button type="button" class="mini-btn${s === cur ? " on" : ""}" data-st="${s ?? ""}">${t(statusKey(n.data.type, s))}</button>`)
    .join("");
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** 沒有選取節點時，在面板上方預覽索引游標或滑鼠所指的節點。 */
export function renderPreview(n: GNode | undefined): void {
  const box = $("noSel");
  if (!n) {
    box.innerHTML = t("panel.noSel");
    box.classList.remove("pv");
    return;
  }
  const body = isFileNode(n.data) ? `📄 ${t("panel.file.head")}` : isChatNode(n.data) ? `💬 ${t("panel.chatNode.head")}` : n.data.body.trim();
  // 預覽框可以拉高，所以多給一些字；放不下的由 CSS 切掉
  const excerpt = body ? body.replace(/\n{3,}/g, "\n\n").slice(0, 1500) + (body.length > 1500 ? "…" : "") : t("common.noBody");
  box.classList.add("pv");
  box.innerHTML =
    `<div class="pv-title"><span class="pv-dot" style="background:${col(nodeColor(n.data), isLight())}"></span>${esc(n.data.title || t("common.untitled"))}</div>` +
    `<div class="pv-body${body ? "" : " empty"}">${esc(excerpt)}</div>` +
    `<div class="pv-meta"><span>${t("panel.preview.links", { n: n.deg })}</span><span>${fmtDate(n.data.created_at).slice(0, 10)}</span>${n.data.pinned ? "<span>📌</span>" : ""}<em>${t("panel.preview.open")}</em></div>`;
}

export function focusTitle(): void {
  setTimeout(() => {
    const t = $<HTMLInputElement>("noteTitle");
    t.focus();
    t.select();
  }, 60);
}

export function initNodePanel(a: NodePanelActions): void {
  actions = a;
  const id = () => current?.data.id;
  const title = $<HTMLInputElement>("noteTitle");
  const body = $<HTMLTextAreaElement>("noteBody");

  // 編輯時「寫入知識庫」按鈕跟著變成「重新寫入」
  title.addEventListener("input", () => {
    if (!id() || title.readOnly) return;
    a.setTitle(id()!, title.value);
    renderKb(id()!);
  });
  body.addEventListener("input", () => {
    if (!id() || body.readOnly) return;
    a.setBody(id()!, body.value);
    renderMentions(id()!, current && isCodeNode(current.data) ? "" : body.value);
    renderKb(id()!);
  });
  const onRef = (e: Event) => {
    const doc = (e.target as Element).closest<HTMLElement>(".bv-file .dl");
    if (doc?.dataset.chatnode && id()) return a.openChatNode(id()!);
    if (doc?.dataset.id) return a.openDoc(doc.dataset.id);
    const r = (e.target as Element).closest<HTMLElement>(".nref");
    if (!r?.dataset.id) return;
    e.preventDefault();
    a.goto(r.dataset.id);
  };
  $("bodyView").addEventListener("click", onRef);
  $("mentions").addEventListener("click", onRef);
  $("bodyView").addEventListener("dblclick", (e) => {
    if ((e.target as Element).closest(".nref") || !id() || (current && isSealedNode(current.data))) return;
    a.toggleEdit(id()!);
    setTimeout(() => body.focus(), 80);
  });
  const addDoc = () => {
    const inp = $<HTMLInputElement>("docInput");
    if (!id() || !inp.value.trim()) return;
    a.addDoc(id()!, inp.value);
    inp.value = "";
  };
  $("btnDocAdd").addEventListener("click", addDoc);
  $("docInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addDoc();
    }
  });
  $("aiBox").addEventListener("click", (e) => {
    const nid = id();
    if (!nid) return;
    const t = e.target as Element;
    const ref = t.closest<HTMLElement>(".nref");
    if (ref?.dataset.id) return a.goto(ref.dataset.id);
    const b = t.closest<HTMLElement>("[data-ai]");
    if (!b) return;
    const act = b.dataset.ai;
    if (act === "run") a.aiSuggest(nid);
    else if (act === "ok") a.aiAccept(nid, [b.dataset.id!]);
    else if (act === "no") a.aiDismiss(nid, b.dataset.id!);
    else if (act === "all") a.aiAccept(nid, (a.aiBox(nid)?.items ?? []).map((s) => s.id));
  });
  $("chatPathBar").addEventListener("click", (e) => {
    if ((e.target as Element).closest(".cp-btn") && id()) a.toggleChatPath(id()!);
  });
  $("citeList").addEventListener("click", (e) => {
    const l = (e.target as Element).closest<HTMLElement>("[data-cite]");
    if (l?.dataset.cite) a.openCite(l.dataset.cite);
  });
  $("docList").addEventListener("click", (e) => {
    const t = e.target as Element;
    const x = t.closest<HTMLElement>(".dx");
    if (x?.dataset.id) return a.removeDoc(x.dataset.id);
    const l = t.closest<HTMLElement>(".dl");
    if (l?.dataset.id) a.openDoc(l.dataset.id);
  });
  title.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      body.focus();
    }
  });
  $("colorRow").addEventListener("click", (e) => {
    const b = (e.target as Element).closest<HTMLElement>(".csw");
    if (!b || !id()) return;
    a.setColor(id()!, b.dataset.c!);
    sfx("color");
  });
  $("statusRow").addEventListener("click", (e) => {
    const b = (e.target as Element).closest<HTMLElement>("[data-st]");
    if (b && id()) a.setStatus(id()!, b.dataset.st || null);
  });
  $<HTMLInputElement>("colorCustom").addEventListener("input", (e) => {
    if (id()) a.setColor(id()!, (e.target as HTMLInputElement).value);
  });
  $("btnEditThis").addEventListener("click", () => id() && a.toggleEdit(id()!));
  $("btnPin").addEventListener("click", () => id() && a.togglePin(id()!));
  $("btnLinkFrom").addEventListener("click", () => id() && a.linkFrom(id()!));
  $("btnActive").addEventListener("click", () => id() && a.toggleActive(id()!));
  $("btnDelete").addEventListener("click", () => id() && a.remove(id()!));
  $("btnKb").addEventListener("click", () => id() && a.kbWrite(id()!));
  $("btnBackIndex").addEventListener("click", () => a.back());
  $("btnCopyBody").addEventListener("click", async () => {
    const text = current?.data.body ?? "";
    if (!text.trim()) return toast(t("panel.copy.none"));
    try {
      await navigator.clipboard.writeText(text);
      toast(t("panel.copy.done", { n: text.length }));
      sfx("copy");
    } catch {
      toast(t("common.copyFail"));
    }
  });
}

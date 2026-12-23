/**
 * 總覽：蓋在畫面上的整頁清單，逐一檢視、編輯這個分頁的節點內文。
 * 每一列可以展開查看全文並直接修改；提供複製、刪除、激活、在圖上顯示、AI 補齊內文，
 * 也可以勾選多個節點一起複製、激活或刪除；勾選就是圖上的多選（editorState.picked），關掉總覽後用上方的批量工具列繼續操作。
 * 打字時不重畫清單（避免游標跳掉），只更新該列的標題與摘要。
 */
import { notReadyText } from "./ai-ready";
import { buildBodyPrompt, cleanBody } from "../ai/body";
import { aiReady, cancel, chatStream, isAborted } from "../ai/client";
import { parallelLimit } from "../ai/config";
import { boostBody } from "../ai/boost-run";
import { BOOST_MAX, BOOST_MIN } from "../ai/boost-level";
import { pool } from "../core/pool";
import { settings } from "../state/settings";
import { confirmReplace, refsText } from "./ai-body";
import { type BodyContext, BodyGenerator } from "./body-gen";
import { $ } from "./dom";
import { type OverviewRow, type OverviewSort, filterRows, isShortAi, preview, rowsToText, sortRows } from "./overview-rows";
import { editorState } from "../state/editor";
import { chooseNum } from "./dialog";
import { toast } from "./toast";
import { type Key, onLangChange, t as tr } from "../i18n";

export interface OverviewHooks {
  rows(): OverviewRow[];
  tabName(): string;
  setTitle(id: string, v: string): void;
  setBody(id: string, v: string): void;
  removeMany(ids: string[]): Promise<void>;
  setActive(ids: string[], on: boolean): void;
  /** 關閉總覽後在圖上選取並飛到這個節點 */
  goto(id: string): void;
  aiContext(id: string): BodyContext | null;
  applyAiBody(id: string, text: string, how: "replace" | "append"): void;
  /** 一鍵補齊：整批覆蓋（一個復原點），回傳寫入幾個 */
  applyAiBodies(bodies: Map<string, string>): Promise<number>;
  /** AI 排版 */
  cluster(): void;
  /** 關閉總覽後把視角移到這些節點（勾選的節點已經是圖上的多選） */
  showPicked(ids: string[]): void;
  /** 關閉時：存檔並更新側面板 */
  closed(): void;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const SORTS: [OverviewSort, Key][] = [
  ["deg", "ov.sort.deg"],
  ["id", "ov.sort.id"],
  ["az", "ov.sort.az"],
  ["len", "ov.sort.len"],
];

let hooks: OverviewHooks;
let gen: BodyGenerator;
let rows: OverviewRow[] = [];
let query = "";
let sortKey: OverviewSort = "deg";
let sortDir: 1 | -1 = 1;
const expanded = new Set<string>();

/** 勾選＝圖上的多選：直接讀寫 editorState.picked（關掉總覽後批量工具列接著用） */
let pickMemo: { arr: string[]; set: Set<string> } | null = null;
const pickSet = () => {
  const arr = editorState.get().picked;
  if (pickMemo?.arr !== arr) pickMemo = { arr, set: new Set(arr) };
  return pickMemo.set;
};
const picked = {
  get size() {
    return editorState.get().picked.length;
  },
  has: (id: string) => pickSet().has(id),
  add(id: string) {
    if (!pickSet().has(id)) editorState.set({ picked: [...editorState.get().picked, id] });
  },
  delete(id: string) {
    if (pickSet().has(id)) editorState.set({ picked: editorState.get().picked.filter((x) => x !== id) });
  },
  /** 一次加入或移除多個（全選時只改一次狀態） */
  setMany(ids: string[], on: boolean) {
    const cur = editorState.get().picked;
    const set = pickSet();
    const ch = new Set(ids);
    editorState.set({ picked: on ? [...cur, ...ids.filter((x) => !set.has(x))] : cur.filter((x) => !ch.has(x)) });
  },
  clear() {
    editorState.set({ picked: [] });
  },
  [Symbol.iterator]: () => editorState.get().picked[Symbol.iterator](),
};

export const overviewOpen = () => $("ovDlg").classList.contains("show");

export function openOverview(): void {
  expanded.clear();
  query = "";
  $<HTMLInputElement>("ovFilter").value = "";
  $("ovDlg").classList.add("show");
  refreshOverview();
  $("ovFilter").focus();
}

/** silent：切換分頁時直接關掉，不呼叫 closed */
export function closeOverview(silent = false): void {
  if (!overviewOpen()) return;
  $("ovDlg").classList.remove("show");
  if (gen.state?.busy) gen.drop();
  // 補齊到一半關掉：停止，已經補好的照樣寫入
  stopFill();
  if (!silent) hooks.closed();
}

/** 資料改變（刪除、復原等）後重畫整個清單 */
export function refreshOverview(): void {
  if (!overviewOpen()) return;
  rows = hooks.rows();
  const alive = new Set(rows.map((r) => r.id));
  for (const id of expanded) if (!alive.has(id)) expanded.delete(id);
  $("ovTab").textContent = hooks.tabName();
  renderSort();
  renderList();
}

function visible(): OverviewRow[] {
  return sortRows(filterRows(rows, query), sortKey, sortDir);
}


function renderSort() {
  $("ovSort").innerHTML = SORTS.map(
    ([k, label]) => `<button type="button" data-sort="${k}"${k === sortKey ? ' class="on"' : ""}>${tr(label)}${k === sortKey && sortDir === -1 ? " ↕" : ""}</button>`,
  ).join("");
}

function flags(r: OverviewRow): string {
  return (
    (r.active ? `<i class="f-act" title="${tr("ov.f.active")}">⚡</i>` : "") +
    (r.pinned ? `<i title="${tr("ov.f.pinned")}">📌</i>` : "") +
    (r.byAi ? `<i class="f-ai" title="${tr("ov.f.ai")}">AI</i>` : "") +
    (isShortAi(r) ? `<i class="f-short" title="${tr("ov.f.short.title")}">${tr("ov.f.short")}</i>` : "") +
    (r.cites ? `<i class="f-cite" title="${tr("ov.f.cites", { n: r.cites })}">📎${r.cites}</i>` : "")
  );
}

function rowHtml(r: OverviewRow): string {
  const open = expanded.has(r.id);
  let h =
    `<div class="ov-row${open ? " open" : ""}${picked.has(r.id) ? " sel" : ""}" data-id="${r.id}">` +
    `<div class="ov-line"><input type="checkbox" class="ov-chk"${picked.has(r.id) ? " checked" : ""} title="${tr("ov.pick")}">` +
    `<span class="dot" style="background:${r.color}"></span><span class="ov-id">${r.label}</span>` +
    `<span class="ov-tt">${esc(r.title || tr("common.untitled"))}</span><span class="ov-flags">${flags(r)}</span>` +
    `<span class="ov-pre">${open ? "" : esc(preview(r.body)) || `<em>${tr("common.noBody")}</em>`}</span>` +
    `<span class="ov-num" title="${tr("ov.deg.title")}">⌁ ${r.deg}</span><span class="ov-num ov-len" title="${tr("ov.len.title")}">${tr("common.chars", { n: r.body.length })}</span>` +
    `<span class="ov-chev">${open ? "▴" : "▾"}</span></div>`;
  if (open) {
    const links = r.links.length
      ? r.links.map((l) => `<button type="button" class="ov-link" data-to="${l.id}" title="${tr("ov.link.title")}">${l.label} ${esc(l.title)}</button>`).join("")
      : `<span class="ov-none">${tr("ov.noLinks")}</span>`;
    h +=
      `<div class="ov-detail">` +
      `<input type="text" class="ov-title" maxlength="200" value="${esc(r.title)}" placeholder="${tr("ov.title.ph")}">` +
      `<textarea class="ov-body" placeholder="${tr("ov.body.ph")}">${esc(r.body)}</textarea>` +
      `<div class="ov-links"><span>${tr("ov.linksLabel")}</span>${links}</div>` +
      `<div class="ov-ai">${aiHtml(r)}</div>` +
      `<div class="ov-acts">` +
      (aiReady() ? `<button type="button" data-act="ai" class="ov-ai-btn">${aiLabel(r)}</button>` : "") +
      `<button type="button" data-act="copy">${tr("ov.copyBody")}</button>` +
      `<button type="button" data-act="goto">${tr("ov.goto")}</button>` +
      `<button type="button" data-act="active">${tr(r.active ? "panel.deactivate" : "panel.activate")}</button>` +
      `<span class="sp"></span><button type="button" data-act="del" class="danger">${tr("ov.delete")}</button></div></div>`;
  }
  return h + "</div>";
}

function aiLabel(r: OverviewRow): string {
  const st = gen.of(r.id);
  if (st?.busy) return tr("ai.stop");
  if (st) return tr("ai.regen");
  return tr(r.body.trim() ? "ai.complete" : "ai.generate");
}

function aiHtml(r: OverviewRow): string {
  const st = gen.of(r.id);
  if (!st) return "";
  const cx = hooks.aiContext(r.id);
  let h = cx ? `<div class="ab-ref">${esc(refsText(cx))}</div>` : "";
  if (st.error) h += `<div class="ab-err">✘ ${esc(st.error)}</div>`;
  if (st.text || st.busy)
    h += `<div class="ab-preview">${esc(st.busy ? st.text : cleanBody(st.text)).replace(/\n/g, "<br>")}${st.busy ? '<span class="qa-caret">▍</span>' : ""}</div>`;
  if (!st.busy && st.text.trim())
    h += `<div class="ab-actions"><button type="button" data-act="replace">${tr("ai.replace")}</button><button type="button" class="no" data-act="drop">${tr("ai.discard")}</button></div>`;
  return h;
}

function renderList() {
  const list = visible();
  $("ovCount").textContent = query ? tr("ov.countFiltered", { m: list.length, n: rows.length }) : tr("ov.count", { n: rows.length });
  $("ovList").innerHTML = list.length
    ? list.map(rowHtml).join("")
    : `<div class="ov-empty">${tr(rows.length ? "ov.noMatch" : "ov.noNodes")}</div>`;
  const all = list.length > 0 && list.every((r) => picked.has(r.id));
  $<HTMLInputElement>("ovAll").checked = all;
  $<HTMLInputElement>("ovAll").indeterminate = !all && list.some((r) => picked.has(r.id));
  $("ovPicked").textContent = picked.size ? tr("ov.picked", { n: picked.size }) : tr("ov.pickHint");
  document.querySelectorAll<HTMLButtonElement>("#ovBulk [data-bulk]").forEach((b) => (b.disabled = !picked.size));
  $("ovExpand").textContent = list.length && list.every((r) => expanded.has(r.id)) ? tr("ov.collapseAll") : tr("ov.expandAll");
  renderFill();
}

// ---- 一鍵補齊內文：AI 自動長出、內文簡短的節點，逐一請 AI 補成完整內文，最後整批覆蓋（一個復原點） ----
let fill: { done: number; total: number; title: string; reqs: Set<string>; stop: boolean } | null = null;
const shortRows = () => visible().filter(isShortAi);

function renderFill() {
  const n = shortRows().length;
  const b = $<HTMLButtonElement>("ovFill");
  b.textContent = tr("ov.fill", { n });
  b.disabled = !!fill || !n;
  b.title = tr(aiReady() ? "ov.fill.title" : "ai.notReady");
  $("ovFillBar").hidden = !fill;
  if (fill)
    $("ovFillBar").innerHTML =
      `<div class="imp-prog"><i style="width:${Math.round((fill.done / fill.total) * 100)}%"></i></div>` +
      `<span>${esc(tr("ov.fill.step", { i: Math.min(fill.done + 1, fill.total), n: fill.total, name: fill.title }))}</span>` +
      `<button type="button" id="ovFillStop" class="ov-tbtn"${fill.stop ? " disabled" : ""}>${tr("common.stop")}</button>`;
}

/** 一鍵補齊（也給 AI 助手呼叫） */
export async function fillShort(): Promise<void> {
  if (fill) return;
  if (!aiReady()) return toast(notReadyText());
  const list = shortRows();
  if (!list.length) return;
  // 選一般補齊（alt）或增強補齊（ok，可以改強度）
  const pick = await chooseNum({
    title: tr("ov.fill.askTitle"),
    msg: tr("ov.fill.ask", { n: list.length }),
    alt: tr("ov.fill.normal"),
    ok: tr("ov.fill.boost"),
    num: { label: tr("ov.fill.level"), value: settings.get().boost, min: BOOST_MIN, max: BOOST_MAX },
  });
  if (!pick.a) return;
  const boost = pick.a === "ok" ? pick.n : 0;
  if (boost) settings.set({ boost });
  const out = new Map<string, string>();
  const st = { done: 0, total: list.length, title: "", reqs: new Set<string>(), stop: false };
  fill = st;
  let failed = 0;
  // 線上服務開了併發時同時補好幾個
  await pool(
    list,
    parallelLimit(settings.get().ai),
    async (r) => {
      st.title = r.title || r.label;
      renderFill();
      const cx = hooks.aiContext(r.id);
      const mine: string[] = [];
      const request = () => {
        const id = crypto.randomUUID();
        mine.push(id);
        st.reqs.add(id);
        return id;
      };
      try {
        if (!cx) return;
        // 增強補齊：同時處理好幾個節點，所以每個節點的題目一題一題問（總請求數不超過併發上限）
        const text = boost
          ? await boostBody(cx, boost, { request, parallel: 1, stopped: () => st.stop })
          : cleanBody(await chatStream(buildBodyPrompt(cx.title, cx.body, cx.refs, cx.source), () => {}, { requestId: request(), feature: "body" }));
        if (text?.trim()) out.set(r.id, text);
        else if (boost && !st.stop) failed++;
      } catch (e) {
        if (!isAborted(e)) failed++;
      } finally {
        for (const id of mine) st.reqs.delete(id);
        st.done++;
        renderFill();
      }
    },
    () => st.stop,
  );
  fill = null;
  const n = out.size ? await hooks.applyAiBodies(out) : 0;
  toast(tr(st.stop ? "ov.fill.stopped" : "ov.fill.done", { n }) + (failed ? tr("ov.fill.failed", { n: failed }) : ""));
  refreshOverview();
  if (overviewOpen()) renderFill();
}

function stopFill() {
  if (!fill) return;
  fill.stop = true;
  for (const id of fill.reqs) void cancel(id);
  renderFill();
}

const rowEl = (id: string) => $("ovList").querySelector<HTMLElement>(`.ov-row[data-id="${id}"]`);
const rowOf = (id: string) => rows.find((r) => r.id === id);

/** AI 串流更新：只換掉該列的 AI 區與按鈕文字，不動輸入框 */
function renderAi() {
  const id = gen.state?.nodeId;
  for (const el of $("ovList").querySelectorAll<HTMLElement>(".ov-row.open")) {
    const r = rowOf(el.dataset.id!);
    if (!r || (r.id !== id && !el.querySelector(".ov-ai")!.innerHTML)) continue;
    el.querySelector(".ov-ai")!.innerHTML = aiHtml(r);
    const b = el.querySelector(".ov-ai-btn");
    if (b) b.textContent = aiLabel(r);
  }
}

async function copy(text: string, what: string) {
  if (!text.trim()) return toast(tr("ov.noCopy"));
  try {
    await navigator.clipboard.writeText(text);
    toast(tr("ov.copied", { what, n: text.length }));
  } catch {
    toast(tr("common.copyFail"));
  }
}

function toggleOpen(id: string) {
  if (expanded.has(id)) expanded.delete(id);
  else expanded.add(id);
  renderList();
}

async function act(id: string, what: string) {
  const r = rowOf(id);
  if (!r) return;
  if (what === "copy") return copy(r.body, tr("ov.what.body"));
  if (what === "goto") {
    closeOverview();
    return hooks.goto(id);
  }
  if (what === "active") {
    hooks.setActive([id], !r.active);
    return refreshOverview();
  }
  if (what === "del") return hooks.removeMany([id]);
  if (what === "ai") {
    if (gen.of(id)?.busy) gen.stop();
    else {
      const cx = hooks.aiContext(id);
      if (cx) void gen.run(id, buildBodyPrompt(cx.title, cx.body, cx.refs, cx.source), "body");
    }
    return;
  }
  if (what === "drop") return gen.drop();
  if (what === "replace") {
    const text = gen.result(id);
    if (!text || !(await confirmReplace(r.body))) return;
    hooks.applyAiBody(id, text, "replace");
    gen.drop();
    r.body = text;
    renderList();
  }
}

async function bulk(what: string) {
  const ids = visible().filter((r) => picked.has(r.id)).map((r) => r.id);
  // 篩選後看不到的已選節點也算在內
  for (const id of picked) if (!ids.includes(id)) ids.push(id);
  if (!ids.length) return;
  if (what === "copy") {
    const list = sortRows(rows.filter((r) => picked.has(r.id)), sortKey, sortDir);
    return copy(rowsToText(list), tr("ov.what.nodes", { n: list.length }));
  }
  if (what === "active" || what === "inactive") {
    hooks.setActive(ids, what === "active");
    toast(tr(what === "active" ? "ov.activatedN" : "ov.deactivatedN", { n: ids.length }));
    return refreshOverview();
  }
  if (what === "del") return hooks.removeMany(ids);
  if (what === "graph") {
    closeOverview();
    hooks.showPicked(ids);
  }
}

export function initOverview(h: OverviewHooks): void {
  hooks = h;
  onLangChange(refreshOverview);
  gen = new BodyGenerator(renderAi);
  $("ovClose").addEventListener("click", () => closeOverview());
  $("ovFill").addEventListener("click", () => void fillShort());
  $("ovCluster").addEventListener("click", () => hooks.cluster());
  $("ovFillBar").addEventListener("click", (e) => {
    if ((e.target as Element).closest("#ovFillStop")) stopFill();
  });
  $("ovDlg").addEventListener("mousedown", (e) => {
    if (e.target === $("ovDlg")) closeOverview();
  });
  $("ovFilter").addEventListener("input", () => {
    query = $<HTMLInputElement>("ovFilter").value;
    renderList();
  });
  $("ovSort").addEventListener("click", (e) => {
    const k = (e.target as Element).closest<HTMLElement>("[data-sort]")?.dataset.sort as OverviewSort | undefined;
    if (!k) return;
    if (k === sortKey) sortDir = sortDir === 1 ? -1 : 1;
    else {
      sortKey = k;
      sortDir = 1;
    }
    renderSort();
    renderList();
  });
  $("ovExpand").addEventListener("click", () => {
    const list = visible();
    const collapse = list.every((r) => expanded.has(r.id));
    for (const r of list) collapse ? expanded.delete(r.id) : expanded.add(r.id);
    renderList();
  });
  $("ovAll").addEventListener("change", () => {
    picked.setMany(
      visible().map((r) => r.id),
      $<HTMLInputElement>("ovAll").checked,
    );
    renderList();
  });

  $("ovBulk").addEventListener("click", (e) => {
    const b = (e.target as Element).closest<HTMLElement>("[data-bulk]")?.dataset.bulk;
    if (b === "none") {
      picked.clear();
      renderList();
    } else if (b) void bulk(b);
  });

  const list = $("ovList");
  list.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const row = t.closest<HTMLElement>(".ov-row");
    if (!row) return;
    const id = row.dataset.id!;
    if (t.classList.contains("ov-chk")) {
      (t as HTMLInputElement).checked ? picked.add(id) : picked.delete(id);
      row.classList.toggle("sel", picked.has(id));
      return renderList();
    }
    const to = t.closest<HTMLElement>("[data-to]")?.dataset.to;
    if (to) {
      expanded.add(to);
      // 篩選掉的話先清除篩選，才看得到
      if (!visible().some((r) => r.id === to)) {
        query = "";
        $<HTMLInputElement>("ovFilter").value = "";
      }
      renderList();
      rowEl(to)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      rowEl(to)?.classList.add("flash");
      return;
    }
    const a = t.closest<HTMLElement>("[data-act]")?.dataset.act;
    if (a) return void act(id, a);
    if (t.closest(".ov-line")) toggleOpen(id);
  });
  list.addEventListener("input", (e) => {
    const t = e.target as HTMLElement;
    const row = t.closest<HTMLElement>(".ov-row");
    const r = row && rowOf(row.dataset.id!);
    if (!r || !row) return;
    if (t.classList.contains("ov-title")) {
      r.title = (t as HTMLInputElement).value;
      hooks.setTitle(r.id, r.title);
      row.querySelector(".ov-tt")!.textContent = r.title || tr("common.untitled");
    } else if (t.classList.contains("ov-body")) {
      r.body = (t as HTMLTextAreaElement).value;
      hooks.setBody(r.id, r.body);
      row.querySelector(".ov-len")!.textContent = tr("common.chars", { n: r.body.length });
      const b = row.querySelector(".ov-ai-btn");
      if (b) b.textContent = aiLabel(r);
    }
  });
}

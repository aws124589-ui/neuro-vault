/**
 * AI 排版的對話框：設定 → （AI 分群 → 預覽：改群名、換顏色、移除某一群）→ 套用。
 * 設定：分群方式（AI 依內容分群／不分群只排列）、分幾群、節點上色、區塊背景、排列方式、群內排法；記在設定裡下次沿用。
 * 預覽時可以「進行二層分群」：每一群再細分成幾個子群（方式和第一層相同；顏色沿用大群，套用時每個子群在大群裡各成一小塊）。
 * 套用時呼叫 graph-editor.applyClusters／arrangeNodes（整批一個復原點）。
 */
import { type ClusterGroup, type ClusterNode, MAX_GROUPS, canSplit, subRange, assignBatches, buildAssignPrompt, buildClusterPrompt, buildNamePrompt, groupRange, listBudget, parseAssign, parseClusters, parseNames, pickSample } from "../ai/cluster";
import { parallelLimit } from "../ai/config";
import { pool } from "../core/pool";
import { aiCtx } from "./doc-import";
import { aiReady, cancel, chatJson, isAborted, kbReady } from "../ai/client";
import { type Vec, autoK, kmeans, representatives } from "../graph/kmeans";
import { embedNodes } from "./node-vectors";
import { linkSimilar } from "./vec-link";
import { NODE_COLORS } from "../canvas/colors";
import { ARRANGES, type Arrange, type Inner } from "../graph/cluster-layout";
import { type LayoutPrefs, MAX_SET_GROUPS, MIN_SET_GROUPS } from "../graph/layout-prefs";
import { t } from "../i18n";
import { settings } from "../state/settings";
import { $ } from "./dom";
import { notReadyHtml, notReadyText } from "./ai-ready";
import { toast } from "./toast";

export interface ClusterHooks {
  nodes(): ClusterNode[];
  locked(): boolean;
  apply(groups: { ids: string[]; color: string | null; subs?: string[][] }[], opts: { nodeColor: boolean; bg: boolean; arrange: Arrange | "keep"; inner: Inner }): Promise<number>;
  arrange(arrange: Arrange | "tree"): Promise<number>;
  /** 開始前：例如關掉總覽，讓使用者看到圖 */
  before(): void;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** 分群用的顏色（最後一色留給「其他」不用） */
// 前 7 色是節點面板的顏色（白色留著），後 5 色是分群多時補的（萊姆、紅、棕、灰藍、淡紫），和前面的色相分得開
const COLORS = [...NODE_COLORS.slice(0, 7), "#b6ff3d", "#ff4040", "#c9a27e", "#8fa8c8", "#e3b8ff"];

/** 排列方式的小圖（區塊示意） */
const ICONS: Record<Arrange | "keep" | "tree", string> = {
  tree: "M15 -3h6v6h-6zM5 9h6v6H5zM25 9h6v6h-6zM0 21h6v6H0zM10 21h6v6h-6zM25 21h6v6h-6zM17.2 3h1.6v3H8.8v3H7.2V4.5H17.2zM18.8 4.5H28.8V9h-1.6V6H18.8zM7.2 15h1.6v6H7.2zM2.2 18h11.6v3h-1.6v-1.5H3.8V21H2.2zM27.2 15h1.6v6h-1.6z",
  grid: "M2 2h8v8H2zM14 2h8v8h-8zM26 2h8v8h-8zM2 14h8v8H2zM14 14h8v8h-8z",
  center: "M14 8h8v8h-8zM2 8h8v8H2zM26 8h8v8h-8zM14 -4h8v8h-8zM14 20h8v8h-8z",
  spiral: "M14 8h8v8h-8zM26 8h8v8h-8zM26 20h8v8h-8zM14 20h8v8h-8zM2 20h8v8H2zM2 8h8v8H2zM2 -4h8v8H2z",
  columns: "M2 2h8v5H2zM2 9h8v5H2zM2 16h8v5H2zM14 2h8v5h-8zM14 9h8v5h-8zM26 2h8v5h-8z",
  keep: "M5 6a3 3 0 1 0 .01 0zM20 3a3 3 0 1 0 .01 0zM29 14a3 3 0 1 0 .01 0zM11 18a3 3 0 1 0 .01 0zM24 22a3 3 0 1 0 .01 0z",
};
const icon = (a: Arrange | "keep" | "tree") => `<svg viewBox="0 -4 36 32" aria-hidden="true"><path d="${ICONS[a]}"/></svg>`;

let hooks: ClusterHooks;
let nodes: ClusterNode[] = [];
/** subs：二層分群的子群（ids 是全部子群合起來） */
let groups: (ClusterGroup & { color: string; subs?: ClusterGroup[] })[] = [];
let other: string[] = [];
let req: string | null = null;
let stage: "setup" | "run" | "preview" = "setup";

const prefs = () => settings.get().layout;
const setPrefs = (p: Partial<LayoutPrefs>) => settings.set({ layout: { ...prefs(), ...p } });

export const clusterOpen = () => $("clDlg").classList.contains("show");

export function closeCluster(): void {
  stopping = true;
  for (const r of live) void cancel(r);
  req = null;
  $("clDlg").classList.remove("show");
}

/** 打開 AI 排版（總覽、「更多」選單、自訂按鈕、AI 助手都從這裡進來）：先到設定頁 */
export async function openCluster(): Promise<void> {
  if (hooks.locked()) return toast(t("doc.locked"));
  nodes = hooks.nodes();
  if (!nodes.length) return toast(t("cl.none"));
  if (nodes.length < 3) return toast(t("cl.few"));
  groups = [];
  other = [];
  stage = "setup";
  $("clDlg").classList.add("show");
  render();
}

// ---- 設定的各個部分（設定頁與預覽頁共用） ----

const radio = (name: string, value: string, on: boolean, label: string, desc: string, extra = "") =>
  `<label class="cl-opt${on ? " on" : ""}">${extra}<input type="radio" name="${name}" value="${value}"${on ? " checked" : ""}><span><b>${label}</b><small>${desc}</small></span></label>`;

const check = (id: string, on: boolean, label: string, disabled = false) =>
  `<label class="cim-org cl-check"><input type="checkbox" data-pref="${id}"${on ? " checked" : ""}${disabled ? " disabled" : ""}><span>${label}</span></label>`;

function sourceHtml(p: LayoutPrefs) {
  return (
    `<div class="cl-sec"><div class="cl-label">${t("cl.src")}</div><div class="cl-opts two">` +
    radio("src", "ai", p.source === "ai", `🤖 ${t("cl.src.ai")}`, t("cl.src.ai.d")) +
    radio("src", "none", p.source === "none", `▦ ${t("cl.src.none")}`, t("cl.src.none.d")) +
    `</div></div>`
  );
}

/** AI 分群的依據：AI 閱讀（每個節點都讓 AI 看）或向量相似（嵌入模型算相似度，AI 只取群名；節點多時快很多） */
function byHtml(p: LayoutPrefs) {
  let h =
    `<div class="cl-sec"><div class="cl-label">${t("cl.by")}</div><div class="cl-opts two">` +
    radio("by", "read", p.by === "read", `📖 ${t("cl.by.read")}`, t("cl.by.read.d")) +
    radio("by", "vector", p.by === "vector", `🧭 ${t("cl.by.vector")}`, t("cl.by.vector.d")) +
    `</div></div>`;
  if (p.by === "vector" && !kbReady()) h += `<div class="imp-warn">${t("cl.by.noModel")}</div>`;
  else if (p.by === "read" && kbReady() && batchPlan().batches) h += `<div class="imp-note">${t("cl.by.suggest")}</div>`;
  return h;
}

function countHtml(p: LayoutPrefs) {
  const opts = [`<option value="0"${p.groups ? "" : " selected"}>${t("cl.count.auto")}</option>`];
  for (let n = MIN_SET_GROUPS; n <= MAX_SET_GROUPS; n++) opts.push(`<option value="${n}"${p.groups === n ? " selected" : ""}>${t("cl.n.groups", { n })}</option>`);
  return `<div class="cl-sec cl-row"><span class="cl-label">${t("cl.count")}</span><select class="cl-sel" data-pref="groups">${opts.join("")}</select></div>`;
}

function colorHtml(p: LayoutPrefs) {
  return (
    `<div class="cl-sec cl-row"><span class="cl-label">${t("cl.colorBy")}</span>` +
    check("nodeColor", p.nodeColor, t("cl.nodeColor")) +
    check("bg", p.bg && arrangeFor(p) !== "keep", t("cl.bg"), arrangeFor(p) === "keep") +
    `</div>`
  );
}

function arrangeHtml(p: LayoutPrefs) {
  const none = p.source === "none";
  // 不分群：多一個「樹狀展開」、直欄變成「分層」；AI 分群：多一個「不移動」，樹狀放在群內排法
  const list: LayoutPrefs["arrange"][] = none ? ["grid", "center", "spiral", "tree", "columns"] : [...ARRANGES, "keep"];
  const cur = arrangeFor(p);
  const items = list.map((a) => {
    const k = none && a !== "grid" ? `cl.lay.${a}.n` : `cl.lay.${a}`;
    return radio("lay", a, cur === a, t(`${k}` as "cl.lay.grid"), t(`${k}.d` as "cl.lay.grid.d"), icon(a));
  });
  let h = `<div class="cl-sec"><div class="cl-label">${t("cl.lay")}</div><div class="cl-opts lay">${items.join("")}</div></div>`;
  if (!none && cur !== "keep")
    h +=
      `<div class="cl-sec cl-row"><span class="cl-label">${t("cl.inner")}</span>` +
      (["hub", "grid", "tree"] as const)
        .map((v) => `<label class="cl-pill${p.inner === v ? " on" : ""}"><input type="radio" name="inner" value="${v}"${p.inner === v ? " checked" : ""}>${t(`cl.inner.${v}`)}</label>`)
        .join("") +
      `</div>`;
  return h;
}

/** 這個分群方式下實際用的排列（不分群沒有「不移動」、AI 分群沒有「樹狀展開」，換成中心展開） */
function arrangeFor(p: LayoutPrefs): LayoutPrefs["arrange"] {
  if (p.source === "none" && p.arrange === "keep") return "center";
  if (p.source === "ai" && p.arrange === "tree") return "center";
  return p.arrange;
}

/** 目前設定下按下去會做什麼的提醒 */
function tipHtml(p: LayoutPrefs) {
  const tips: string[] = [];
  const a = arrangeFor(p);
  if (a !== "keep") tips.push(t("cl.tip.pin"));
  if (p.source === "ai" && a !== "keep" && p.bg) tips.push(t("cl.tip.bg"));
  tips.push(t("cl.tip.undo"));
  return `<div class="imp-note">${tips.join(" ")}</div>`;
}

function render() {
  const p = prefs();
  if (stage === "setup") {
    let h = sourceHtml(p);
    if (p.source === "ai") h += byHtml(p) + countHtml(p) + colorHtml(p);
    h += arrangeHtml(p);
    if (p.source === "ai" && !aiReady()) h += notReadyHtml();
    if (p.source === "ai" && p.by === "read" && batchPlan().batches) h += `<div class="imp-note">${t("cl.many", { n: nodes.length.toLocaleString(), s: batchPlan().sample, b: batchPlan().batches })}</div>`;
    h += tipHtml(p);
    $("clBody").innerHTML = h;
    return renderFoot();
  }
  if (stage === "run") return renderFoot();
  // 預覽：分群結果＋可以再改上色與排列
  let h = `<p class="imp-note">${t("cl.hint")}</p>`;
  if (lastVecs) {
    const v = settings.get().vecLink;
    h += `<label class="cim-org cl-check"><input type="checkbox" data-also-link${alsoLink ? " checked" : ""}><span>${t("cl.alsoLink", { max: v.max, min: v.min.toFixed(2) })}</span></label>`;
  }
  groups.forEach((g, i) => {
    h +=
      `<div class="cl-g" data-g="${i}"><div class="cl-top">` +
      `<button type="button" class="cl-sw" data-color style="--c:${g.color}" title="${t("cl.color")}"></button>` +
      `<input class="cl-name" maxlength="24" value="${esc(g.name)}"><span class="cl-n">${t("cl.n", { n: g.ids.length })}</span>` +
      `<button type="button" class="cl-rm" data-rm title="${t("cl.remove")}">✕</button></div>` +
      (g.subs
        ? g.subs
            .map(
              (s, j) =>
                `<div class="cl-sub" data-s="${j}"><div class="cl-top"><span class="cl-sub-dot" style="--c:${g.color}"></span>` +
                `<input class="cl-sname" maxlength="24" value="${esc(s.name)}"><span class="cl-n">${t("cl.n", { n: s.ids.length })}</span></div>` +
                `<div class="cl-mem">${chips(s.ids, SUB_CHIP_MAX)}</div></div>`,
            )
            .join("")
        : `<div class="cl-mem">${chips(g.ids)}</div>`) +
      "</div>";
  });
  if (other.length)
    h +=
      `<div class="cl-g cl-other"><div class="cl-top"><span class="cl-sw none"></span><b>${t("cl.other")}</b><span class="cl-n">${t("cl.n", { n: other.length })}</span></div>` +
      `<div class="cl-mem">${chips(other)}</div></div>`;
  h += `<div class="cl-more">` + colorHtml(p) + arrangeHtml(p) + tipHtml(p) + `</div>`;
  $("clBody").innerHTML = h;
  renderFoot();
}

function renderFoot() {
  const p = prefs();
  let h = `<span class="sp"></span>`;
  if (stage === "setup") {
    const go = p.source === "none" ? t("cl.go.arrange") : t("cl.go.ai");
    h +=
      `<button type="button" data-cl="cancel">${t("common.cancel")}</button>` +
      `<button type="button" class="primary" data-cl="go"${p.source === "ai" && (!aiReady() || (p.by === "vector" && !kbReady())) ? " disabled" : ""}>${go}</button>`;
  } else if (stage === "run") h += `<button type="button" data-cl="stop">${t("common.stop")}</button>`;
  else
    h =
      `<button type="button" data-cl="setup">${t("cl.back")}</button><span class="sp"></span>` +
      (groups.some((g) => g.subs) ? `<button type="button" data-cl="unsub">${t("cl.sub.undo")}</button>` : "") +
      (groups.some((g) => !g.subs && canSplit(g.ids.length))
        ? `<button type="button" data-cl="sub" title="${t("cl.sub.go.title")}"${aiReady() ? "" : " disabled"}>${t("cl.sub.go")}</button>`
        : "") +
      `<button type="button" data-cl="retry">${t("cl.retry")}</button>` +
      `<button type="button" data-cl="cancel">${t("common.cancel")}</button>` +
      `<button type="button" class="primary" data-cl="apply"${groups.length ? "" : " disabled"}>${t("cl.apply")}</button>`;
  $("clFoot").innerHTML = h;
}

/** 預覽每群最多列幾個節點（幾千個節點全列出來，改群名、換顏色時整頁重畫會很慢） */
const CHIP_MAX = 60;
let byId = new Map<string, ClusterNode>();
const chip = (id: string) => {
  if (byId.size !== nodes.length) byId = new Map(nodes.map((n) => [n.id, n]));
  const n = byId.get(id);
  return n ? `<span class="cl-chip"><b>${n.label}</b>${esc(n.title || t("common.untitled"))}</span>` : "";
};
/** 子群每個最多列幾個 */
const SUB_CHIP_MAX = 24;
const chips = (ids: string[], max = CHIP_MAX) =>
  ids.slice(0, max).map(chip).join("") + (ids.length > max ? `<span class="cl-chip cl-more">${t("cl.more", { n: (ids.length - max).toLocaleString() })}</span>` : "");

/** 設定頁的主按鈕：不分群就直接排列；AI 分群就開始請 AI 分群 */
async function go() {
  const p = prefs();
  if (p.source === "none") {
    const lay = arrangeFor(p);
    hooks.before();
    const n = await hooks.arrange(lay === "keep" ? "center" : lay);
    closeCluster();
    if (n) toast(t("cl.arranged", { n }));
    return;
  }
  if (!aiReady()) return toast(notReadyText());
  await (p.by === "vector" ? runVector() : run());
}

/** 節點多時的分批計畫：定群的樣本幾個、其餘要分幾批歸群（0 表示一次就能送完） */
function batchPlan(): { sample: number; batches: number } {
  const budget = listBudget(aiCtx());
  const sample = pickSample(nodes, budget);
  if (sample.length === nodes.length) return { sample: sample.length, batches: 0 };
  const picked = new Set(sample.map((n) => n.id));
  return { sample: sample.length, batches: assignBatches(nodes.filter((n) => !picked.has(n.id)), budget).length };
}

/** 進行中的請求（分批時會同時有好幾個）；按「停止」時全部取消 */
const live = new Set<string>();
let stopping = false;

function progress(step: string, done: number, total: number, note = "") {
  $("clBody").innerHTML =
    `<div class="imp-step">${step}</div>` +
    `<div class="imp-prog${total ? "" : " busy"}"><i style="width:${total ? Math.round((done / total) * 100) : 0}%"></i></div>` +
    (note ? `<div class="imp-note">${note}</div>` : "");
}

async function ask<T>(prompt: Parameters<typeof chatJson>[0]): Promise<T> {
  const id = crypto.randomUUID();
  live.add(id);
  try {
    return (await chatJson(prompt, { feature: "cluster", requestId: id })) as T;
  } finally {
    live.delete(id);
  }
}

/**
 * AI 分群。節點不多時一次送完；多的時候分兩步：
 * 1. 平均挑一批代表性的節點（清單放得進上下文），請 AI 定出群與群名
 * 2. 其餘的依上下文切批，同時送出（併發照 AI 設定），每批請 AI 歸到已定的群；失敗的批次重試一次，還是失敗就放進「其他」
 * 按「停止」保留已經分好的，其餘放進「其他」。
 */
async function run() {
  lastVecs = null;
  const id = crypto.randomUUID();
  req = id;
  stage = "run";
  stopping = false;
  groups = [];
  const p = prefs();
  const budget = listBudget(aiCtx());
  const sample = pickSample(nodes, budget);
  const batched = sample.length < nodes.length;
  const t0 = performance.now();
  progress(t("cl.running", { n: sample.length.toLocaleString() }), 0, 0, batched ? t("cl.define", { n: sample.length.toLocaleString(), total: nodes.length.toLocaleString() }) : "");
  renderFoot();
  try {
    const raw = await ask<unknown>(buildClusterPrompt(sample, p.groups));
    if (req !== id) return;
    const got = parseClusters(raw, sample, p.groups || undefined);
    if (!got.length) return fail(t("cl.empty"));
    groups = got.map((g, i) => ({ ...g, color: COLORS[i % COLORS.length] }));
    if (batched) {
      const picked = new Set(sample.map((n) => n.id));
      const rest = nodes.filter((n) => !picked.has(n.id));
      const batches = assignBatches(rest, budget);
      let done = sample.length;
      let failed = 0;
      const show = () => {
        const sec = (performance.now() - t0) / 1000;
        const left = done > sample.length ? (sec / (done - sample.length)) * (nodes.length - done) : 0;
        progress(
          t("cl.assigning", { done: done.toLocaleString(), total: nodes.length.toLocaleString() }),
          done,
          nodes.length,
          t("cl.assign.note", { g: groups.length, b: batches.length, s: Math.round(sec), left: left ? Math.round(left) : "—" }) + (failed ? " " + t("cl.assign.failed", { n: failed }) : ""),
        );
      };
      show();
      await pool(
        batches,
        parallelLimit(settings.get().ai),
        async (b) => {
          let got: Map<string, number> | null = null;
          for (let attempt = 0; attempt < 2 && !got && !stopping; attempt++) {
            try {
              got = parseAssign(await ask<unknown>(buildAssignPrompt(groups, b)), b, groups.length);
            } catch (e) {
              if (isAborted(e)) return;
            }
          }
          if (req !== id) return;
          if (!got) failed++;
          else for (const [nid, gi] of got) groups[gi].ids.push(nid);
          done += b.length;
          show();
        },
        () => stopping || req !== id,
      );
      if (req !== id) return;
    }
    const used = new Set(groups.flatMap((g) => g.ids));
    other = nodes.filter((n) => !used.has(n.id)).map((n) => n.id);
    stage = "preview";
    render();
  } catch (e) {
    if (req !== id || isAborted(e)) return;
    fail(t("cl.fail", { err: (e as Error).message }));
  } finally {
    if (req === id) req = null;
  }
}

/** 每群給 AI 看幾個代表標題來取名 */
const NAME_PER = 12;

/** 最近一次向量分群的向量（套用時「同時連結相似的節點」用，不用再轉一次） */
let lastVecs: Vec[] | null = null;
/** 預覽頁勾選「同時連結相似的節點」 */
let alsoLink = false;

/**
 * 依向量相似分群：
 * 1. 每個節點的標題＋內文開頭用嵌入模型轉成向量（分批，併發照 AI 設定）
 * 2. 在本機做 k-means（群數自動時試 2～12 群挑最分得開的）
 * 3. 每群取最靠近中心的幾個標題，請 AI 一次替所有群取名（失敗就用「#1」「#2」）
 * 轉向量途中按「停止」回到設定（向量不完整就分不了群）。
 */
async function runVector() {
  const id = crypto.randomUUID();
  req = id;
  stage = "run";
  stopping = false;
  groups = [];
  const p = prefs();
  const t0 = performance.now();
  lastVecs = null;
  renderFoot();
  try {
    const show = (done: number, total: number) => {
      const sec = (performance.now() - t0) / 1000;
      const left = done ? (sec / done) * (total - done) : 0;
      progress(t("cl.embedding", { done: done.toLocaleString(), total: total.toLocaleString() }), done, total, t("cl.embed.note", { s: Math.round(sec), left: left ? Math.round(left) : "—" }));
    };
    let vecs: Vec[] | null;
    try {
      vecs = await embedNodes(nodes, { onProgress: show, stopped: () => stopping || req !== id, live });
    } catch (e) {
      if (req !== id || isAborted(e)) return;
      return fail(t("cl.fail", { err: (e as Error).message }));
    }
    if (req !== id) return;
    if (!vecs) {
      stage = "setup";
      return render();
    }
    lastVecs = vecs;
    progress(t("cl.vec.grouping"), 0, 0);
    await new Promise((r) => setTimeout(r, 30));
    const range = groupRange(nodes.length);
    const k = p.groups ? Math.min(p.groups, nodes.length) : autoK(vecs, range.min, Math.min(range.max, MAX_GROUPS));
    const km = kmeans(vecs, k, 40, 7);
    const reps = representatives(vecs, km, NAME_PER);
    progress(t("cl.vec.naming", { n: k }), 0, 0);
    let names: string[];
    try {
      names = parseNames(await ask<unknown>(buildNamePrompt(reps.map((r) => r.map((i) => nodes[i].title)))), k);
    } catch (e) {
      if (req !== id || isAborted(e)) return;
      names = Array.from({ length: k }, (_, i) => `#${i + 1}`);
    }
    if (req !== id) return;
    const ids: string[][] = Array.from({ length: k }, () => []);
    km.assign.forEach((g, i) => ids[g].push(nodes[i].id));
    // 大的群排前面（先拿到前面的顏色）
    groups = ids
      .map((list, i) => ({ name: names[i], ids: list }))
      .filter((g) => g.ids.length)
      .sort((a, b) => b.ids.length - a.ids.length)
      .map((g, i) => ({ ...g, color: COLORS[i % COLORS.length] }));
    other = [];
    stage = "preview";
    render();
  } catch (e) {
    if (req !== id || isAborted(e)) return;
    fail(t("cl.fail", { err: (e as Error).message }));
  } finally {
    if (req === id) req = null;
  }
}

/** 讀內容細分一群：和第一層相同（樣本定子群、其餘分批歸群）；分不出 2 個子群時回傳 null */
async function readSplit(g: ClusterGroup, id: string): Promise<ClusterGroup[] | null> {
  const list = g.ids.map((i) => byId.get(i)).filter((n): n is ClusterNode => !!n);
  const budget = listBudget(aiCtx());
  const sample = pickSample(list, budget);
  const range = subRange(list.length);
  const subs = parseClusters(await ask<unknown>(buildClusterPrompt(sample, 0, { name: g.name, ...range })), sample, range.max);
  if (req !== id || subs.length < 2) return null;
  if (sample.length < list.length) {
    const picked = new Set(sample.map((n) => n.id));
    await pool(
      assignBatches(
        list.filter((n) => !picked.has(n.id)),
        budget,
      ),
      parallelLimit(settings.get().ai),
      async (b) => {
        let got: Map<string, number> | null = null;
        for (let attempt = 0; attempt < 2 && !got && !stopping; attempt++) {
          try {
            got = parseAssign(await ask<unknown>(buildAssignPrompt(subs, b)), b, subs.length);
          } catch (e) {
            if (isAborted(e)) return;
          }
        }
        if (got && req === id) for (const [nid, si] of got) subs[si].ids.push(nid);
      },
      () => stopping || req !== id,
    );
  }
  // 沒歸到子群的放進「其他」，大群的節點一個都不少
  const used = new Set(subs.flatMap((s) => s.ids));
  const rest = g.ids.filter((i) => !used.has(i));
  if (rest.length) subs.push({ name: t("cl.sub.rest"), ids: rest });
  return subs;
}

/** 用向量細分一群（第一層是向量分群時，向量已經算好）；分不出 2 個子群時回傳 null */
async function vecSplit(g: ClusterGroup, vecs: Vec[], index: Map<string, number>, id: string): Promise<ClusterGroup[] | null> {
  const at = g.ids.map((i) => index.get(i)).filter((i): i is number => i !== undefined);
  const sub = at.map((i) => vecs[i]);
  const k = autoK(sub, 2, subRange(sub.length).max);
  if (k < 2) return null;
  const km = kmeans(sub, k, 40, 7);
  const ids: string[][] = Array.from({ length: k }, () => []);
  km.assign.forEach((c, j) => ids[c].push(nodes[at[j]].id));
  let names: string[];
  try {
    const reps = representatives(sub, km, NAME_PER);
    names = parseNames(await ask<unknown>(buildNamePrompt(reps.map((r) => r.map((j) => nodes[at[j]].title)), g.name)), k);
  } catch (e) {
    if (isAborted(e)) throw e;
    names = Array.from({ length: k }, (_, i) => `#${i + 1}`);
  }
  if (req !== id) return null;
  const subs = ids.map((list, i) => ({ name: names[i], ids: list })).filter((s) => s.ids.length).sort((a, b) => b.ids.length - a.ids.length);
  return subs.length > 1 ? subs : null;
}

/**
 * 二層分群：每個夠大（至少 SUB_MIN 個節點）、還沒細分的群，再分成 2～6 個子群。
 * 第一層是向量分群就用同一批向量（只請 AI 取子群名，各群同時送出）；第一層是讀內容就請 AI 讀這一群再細分（一群一群來）。
 * 按「停止」保留已經細分好的群。
 */
async function runSub() {
  const todo = groups.filter((g) => !g.subs && canSplit(g.ids.length));
  if (!todo.length) return toast(t("cl.sub.none"));
  const id = crypto.randomUUID();
  req = id;
  stage = "run";
  stopping = false;
  if (byId.size !== nodes.length) byId = new Map(nodes.map((n) => [n.id, n]));
  const vecs = lastVecs;
  const index = vecs ? new Map(nodes.map((n, i) => [n.id, i])) : null;
  const t0 = performance.now();
  let done = 0;
  let failed = 0;
  const show = () =>
    progress(
      t("cl.sub.running", { done, total: todo.length }),
      done,
      todo.length,
      t("cl.sub.note", { s: Math.round((performance.now() - t0) / 1000) }) + (failed ? " " + t("cl.sub.failed", { n: failed }) : ""),
    );
  show();
  renderFoot();
  const one = async (g: (typeof groups)[number]) => {
    try {
      const subs = vecs && index ? await vecSplit(g, vecs, index, id) : await readSplit(g, id);
      if (req === id && subs) g.subs = subs;
    } catch (e) {
      if (isAborted(e)) return;
      failed++;
    }
    done++;
    if (req === id) show();
  };
  try {
    if (vecs) await pool(todo, parallelLimit(settings.get().ai), one, () => stopping || req !== id);
    else
      for (const g of todo) {
        if (stopping || req !== id) break;
        await one(g);
      }
  } finally {
    if (req === id) req = null;
  }
  // 中途按了「設定」回到第一步就不再顯示預覽
  if (stage !== "run") return;
  stage = "preview";
  render();
}

/** 停止：定群還沒完成就整個取消；歸群中就保留已經分好的 */
function stop() {
  stopping = true;
  for (const r of live) void cancel(r);
  if (!groups.length) {
    req = null;
    stage = "setup";
    render();
  }
}

/** 分群失敗：顯示錯誤，可以重試或回到設定 */
function fail(msg: string) {
  $("clBody").innerHTML = `<div class="imp-err">${esc(msg)}</div>`;
  $("clFoot").innerHTML =
    `<button type="button" data-cl="setup">${t("cl.back")}</button><span class="sp"></span>` +
    `<button type="button" data-cl="retry">${t("cl.retry")}</button><button type="button" data-cl="cancel">${t("common.cancel")}</button>`;
}

async function apply() {
  const p = prefs();
  const list = groups.filter((g) => g.ids.length);
  hooks.before();
  const n = await hooks.apply([...list.map((g) => ({ ids: g.ids, color: g.color, subs: g.subs?.map((s) => s.ids) })), { ids: other, color: null }], {
    nodeColor: p.nodeColor,
    bg: p.bg,
    arrange: (() => {
      const a = arrangeFor(p);
      return a === "tree" ? "center" : a;
    })(),
    inner: p.inner,
  });
  const vecs = lastVecs;
  const linkNodes = nodes;
  closeCluster();
  toast(t("cl.applied", { n, g: list.length }));
  // 分群套用之後再連結（各自一個復原點）
  if (alsoLink && vecs) {
    toast(t("cl.linking"));
    const m = await linkSimilar(linkNodes, vecs);
    toast(t("vl.done", { n: m.toLocaleString() }));
  }
}

export function initCluster(h: ClusterHooks): void {
  hooks = h;
  $("clTitle").textContent = t("cl.title");
  $("clTitle").dataset.i18n = "cl.title";
  $("clFoot").addEventListener("click", (e) => {
    const a = (e.target as Element).closest<HTMLElement>("[data-cl]")?.dataset.cl;
    if (a === "cancel") closeCluster();
    else if (a === "go") void go();
    else if (a === "retry") void (prefs().by === "vector" ? runVector() : run());
    else if (a === "stop") stop();
    else if (a === "sub") void runSub();
    else if (a === "unsub") {
      for (const g of groups) delete g.subs;
      render();
    } else if (a === "apply") void apply();
    else if (a === "setup") {
      stopping = true;
      for (const r of live) void cancel(r);
      req = null;
      stage = "setup";
      render();
    }
  });
  $("clBody").addEventListener("click", (e) => {
    const el = e.target as Element;
    const gi = Number(el.closest<HTMLElement>("[data-g]")?.dataset.g);
    const g = groups[gi];
    if (!g) return;
    if (el.closest("[data-color]")) {
      g.color = COLORS[(COLORS.indexOf(g.color) + 1) % COLORS.length];
      render();
    } else if (el.closest("[data-rm]")) {
      other.push(...g.ids);
      groups.splice(gi, 1);
      render();
    }
  });
  $("clBody").addEventListener("input", (e) => {
    const el = e.target as HTMLInputElement;
    const g = groups[Number(el.closest<HTMLElement>("[data-g]")?.dataset.g)];
    if (g && el.classList.contains("cl-name")) g.name = el.value;
    const s = g?.subs?.[Number(el.closest<HTMLElement>("[data-s]")?.dataset.s)];
    if (s && el.classList.contains("cl-sname")) s.name = el.value;
  });
  $("clBody").addEventListener("change", (e) => {
    const el = e.target as HTMLInputElement;
    if (el.hasAttribute("data-also-link")) {
      alsoLink = el.checked;
      return;
    }
    if (el.name === "src") setPrefs({ source: el.value === "none" ? "none" : "ai" });
    else if (el.name === "by") setPrefs({ by: el.value === "vector" ? "vector" : "read" });
    else if (el.name === "lay") setPrefs({ arrange: el.value as LayoutPrefs["arrange"] });
    else if (el.name === "inner") setPrefs({ inner: el.value === "grid" || el.value === "tree" ? el.value : "hub" });
    else if (el.dataset.pref === "groups") setPrefs({ groups: Number(el.value) });
    else if (el.dataset.pref === "nodeColor") setPrefs({ nodeColor: el.checked });
    else if (el.dataset.pref === "bg") setPrefs({ bg: el.checked });
    else return;
    // 改了設定就重畫（保留捲動位置）
    const top = $("clBody").scrollTop;
    render();
    $("clBody").scrollTop = top;
  });
  // 對話框裡打字時不觸發畫布快捷鍵
  $("clDlg").addEventListener("keydown", (e) => {
    if (e.key !== "Escape") e.stopPropagation();
  });
}

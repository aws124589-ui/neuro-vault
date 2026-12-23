/**
 * 向量連結：用「個人知識庫」設定的嵌入模型，把目前分頁裡彼此最像的節點連起來（不用對話模型、不附理由，只記相似度）。
 * 設定（每個節點最多幾條、相似門檻）→ 計算（轉向量、比對）→ 預覽（會建立幾條、最像與門檻附近的例子，調設定立即更新）→ 建立（整批一個復原點）。
 * AI 排版的向量分群也可以順便連結（linkSimilar）。
 */
import { cancel, isAborted, kbReady } from "../ai/client";
import type { Vec } from "../graph/kmeans";
import { type Neighbor, type Pair, TOP, neighbors, pickPairs } from "../graph/similar";
import { t } from "../i18n";
import { settings } from "../state/settings";
import { $ } from "./dom";
import { type VecNode, embedNodes } from "./node-vectors";
import { toast } from "./toast";

export interface VecLinkHooks {
  nodes(): VecNode[];
  locked(): boolean;
  isLinked(a: string, b: string): boolean;
  linkMany(items: { a: string; b: string; s: number }[], origin: (s: number) => { ai_model: string | null; note: string }): Promise<number>;
  /** 開始前：例如關掉總覽 */
  before(): void;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** 預覽列幾組例子 */
const EXAMPLES = 6;

let hooks: VecLinkHooks;
let stage: "setup" | "run" | "preview" = "setup";
let nodes: VecNode[] = [];
let nb: Neighbor[][] | null = null;
let pairs: Pair[] = [];
let req: string | null = null;
let stopping = false;
const live = new Set<string>();

export const vecLinkOpen = () => $("vlDlg").classList.contains("show");

/** 連結記的來源：嵌入模型與「向量相似 0.83」 */
const origin = (s: number) => ({ ai_model: settings.get().kb.model || null, note: t("vl.note", { s: s.toFixed(2) }) });

/** 依目前的設定挑出要連的（已經有連結的不算） */
function pick(): Pair[] {
  if (!nb) return [];
  const { max, min } = settings.get().vecLink;
  return pickPairs(nb, max, min, (a, b) => hooks.isLinked(nodes[a].id, nodes[b].id));
}

/** 向量算好之後找出相似的節點對並建立連結（AI 排版向量分群「同時連結」用）。回傳建立幾條 */
export async function linkSimilar(list: VecNode[], vecs: Vec[]): Promise<number> {
  const n = await neighbors(vecs, TOP, async () => {
    await new Promise((r) => setTimeout(r, 0));
    return true;
  });
  if (!n) return 0;
  const { max, min } = settings.get().vecLink;
  const ps = pickPairs(n, max, min, (a, b) => hooks.isLinked(list[a].id, list[b].id));
  return hooks.linkMany(
    ps.map((p) => ({ a: list[p.a].id, b: list[p.b].id, s: p.s })),
    origin,
  );
}

export function openVecLink(): void {
  if (hooks.locked()) return toast(t("doc.locked"));
  nodes = hooks.nodes();
  if (nodes.length < 2) return toast(t("vl.few"));
  nb = null;
  pairs = [];
  stage = "setup";
  $("vlDlg").classList.add("show");
  render();
}

export function closeVecLink(): void {
  stopping = true;
  for (const r of live) void cancel(r);
  req = null;
  $("vlDlg").classList.remove("show");
}

function optsHtml() {
  const { max, min } = settings.get().vecLink;
  const opts = Array.from({ length: 10 }, (_, i) => i + 1)
    .map((n) => `<option value="${n}"${n === max ? " selected" : ""}>${t("vl.maxN", { n })}</option>`)
    .join("");
  return (
    `<div class="cl-sec cl-row"><span class="cl-label">${t("vl.max")}</span><select class="cl-sel" data-vl="max">${opts}</select></div>` +
    `<div class="cl-sec cl-row"><span class="cl-label">${t("vl.min")}</span><input type="range" class="vl-range" data-vl="min" min="0.5" max="0.95" step="0.01" value="${min}"><b class="vl-min">${min.toFixed(2)}</b></div>` +
    `<div class="imp-note">${t("vl.min.tip")}</div>`
  );
}

function render() {
  const foot = $("vlFoot");
  if (stage === "setup") {
    let h = `<p class="imp-note">${t("vl.intro")}</p>` + optsHtml();
    if (!kbReady()) h += `<div class="imp-warn">${t("cl.by.noModel")}</div>`;
    $("vlBody").innerHTML = h;
    foot.innerHTML = `<span class="sp"></span><button type="button" data-vl-a="cancel">${t("common.cancel")}</button><button type="button" class="primary" data-vl-a="go"${kbReady() ? "" : " disabled"}>${t("vl.go")}</button>`;
    return;
  }
  if (stage === "run") {
    foot.innerHTML = `<span class="sp"></span><button type="button" data-vl-a="stop">${t("common.stop")}</button>`;
    return;
  }
  renderPreview();
  foot.innerHTML =
    `<button type="button" data-vl-a="setup">${t("cl.back")}</button><span class="sp"></span>` +
    `<button type="button" data-vl-a="cancel">${t("common.cancel")}</button>` +
    `<button type="button" class="primary" data-vl-a="apply"${pairs.length ? "" : " disabled"}>${t("vl.apply", { n: pairs.length.toLocaleString() })}</button>`;
}

/** 預覽：設定（拖曳時不重畫，避免拉桿中斷）＋結果區 */
function renderPreview() {
  $("vlBody").innerHTML = optsHtml() + `<div id="vlPrev"></div>`;
  updatePreview();
}

function updatePreview() {
  pairs = pick();
  const touched = new Set(pairs.flatMap((p) => [p.a, p.b])).size;
  const row = (p: Pair) =>
    `<div class="vl-ex"><span>${esc(nodes[p.a].label)} ${esc(nodes[p.a].title || t("common.untitled"))}</span><i>↔</i><span>${esc(nodes[p.b].label)} ${esc(nodes[p.b].title || t("common.untitled"))}</span><b>${p.s.toFixed(2)}</b></div>`;
  let h = `<div class="imp-step">${pairs.length ? t("vl.summary", { n: pairs.length.toLocaleString(), m: touched.toLocaleString(), total: nodes.length.toLocaleString() }) : t("vl.none")}</div>`;
  if (pairs.length) {
    h += `<div class="cl-label">${t("vl.top")}</div>` + pairs.slice(0, EXAMPLES).map(row).join("");
    if (pairs.length > EXAMPLES) h += `<div class="cl-label">${t("vl.edge")}</div>` + pairs.slice(-Math.min(EXAMPLES, pairs.length - EXAMPLES)).map(row).join("");
  }
  h += `<div class="imp-note">${t("vl.undo")}</div>`;
  $("vlPrev").innerHTML = h;
  const ok = document.querySelector<HTMLButtonElement>("#vlFoot [data-vl-a=apply]");
  if (ok) {
    ok.textContent = t("vl.apply", { n: pairs.length.toLocaleString() });
    ok.disabled = !pairs.length;
  }
}

function progress(step: string, done: number, total: number) {
  $("vlBody").innerHTML = `<div class="imp-step">${step}</div><div class="imp-prog"><i style="width:${total ? Math.round((done / total) * 100) : 0}%"></i></div>`;
}

async function go() {
  const id = crypto.randomUUID();
  req = id;
  stopping = false;
  stage = "run";
  render();
  try {
    const vecs = await embedNodes(nodes, {
      onProgress: (d, n) => progress(t("cl.embedding", { done: d.toLocaleString(), total: n.toLocaleString() }), d, n),
      stopped: () => stopping || req !== id,
      live,
    });
    if (req !== id) return;
    if (!vecs) {
      stage = "setup";
      return render();
    }
    nb = await neighbors(vecs, TOP, async (d) => {
      progress(t("vl.comparing", { done: d.toLocaleString(), total: vecs.length.toLocaleString() }), d, vecs.length);
      await new Promise((r) => setTimeout(r, 0));
      return !stopping && req === id;
    });
    if (req !== id) return;
    if (!nb) {
      stage = "setup";
      return render();
    }
    stage = "preview";
    render();
  } catch (e) {
    if (req !== id || isAborted(e)) return;
    stage = "setup";
    render();
    $("vlBody").insertAdjacentHTML("afterbegin", `<div class="imp-err">${esc(t("cl.fail", { err: (e as Error).message }))}</div>`);
  } finally {
    if (req === id) req = null;
  }
}

async function apply() {
  hooks.before();
  const n = await hooks.linkMany(
    pairs.map((p) => ({ a: nodes[p.a].id, b: nodes[p.b].id, s: p.s })),
    origin,
  );
  closeVecLink();
  toast(t("vl.done", { n: n.toLocaleString() }));
}

export function initVecLink(h: VecLinkHooks): void {
  hooks = h;
  $("vlClose").addEventListener("click", closeVecLink);
  $("vlFoot").addEventListener("click", (e) => {
    const a = (e.target as Element).closest<HTMLElement>("[data-vl-a]")?.dataset.vlA;
    if (a === "cancel") closeVecLink();
    else if (a === "go") void go();
    else if (a === "stop") {
      stopping = true;
      for (const r of live) void cancel(r);
    } else if (a === "apply") void apply().catch((err) => toast((err as Error).message));
    else if (a === "setup") {
      stage = "setup";
      render();
    }
  });
  $("vlBody").addEventListener("input", (e) => {
    const el = e.target as HTMLInputElement;
    const v = settings.get().vecLink;
    if (el.dataset.vl === "min") settings.set({ vecLink: { ...v, min: Number(el.value) } });
    else if (el.dataset.vl === "max") settings.set({ vecLink: { ...v, max: Number(el.value) } });
    else return;
    const b = $("vlBody").querySelector(".vl-min");
    if (b) b.textContent = settings.get().vecLink.min.toFixed(2);
    // 預覽時立即重新挑（不用重新比對）
    if (stage === "preview") updatePreview();
  });
  $("vlDlg").addEventListener("keydown", (e) => {
    if (e.key !== "Escape") e.stopPropagation();
  });
}

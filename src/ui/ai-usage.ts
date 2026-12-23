/**
 * 設定頁「AI 模型」下方的 Token 用量：總數、每天的長條圖、依模型與依功能的排行。
 * 數字是 AI 服務回報的（沒回報時用字數估計），記在本機，不進知識庫與備份。
 */
import { aiUsage } from "../data/api";
import { type SrcKind, type UsageFile, type UsageRow, daysAgo, fmtTokens, kindOf, summarize, tokensOf } from "../ai/usage-stats";
import { PROVIDERS, providerName } from "../ai/config";
import { vendorOf } from "../ai/vendors";
import { type Key, t as tr } from "../i18n";
import { ask } from "./dialog";
import { toast } from "./toast";

type Range = "today" | "7" | "30" | "all";
const RANGES: Range[] = ["today", "7", "30", "all"];
/** 「全部」時長條圖最多畫幾天 */
const MAX_BARS = 90;
/** 有自己名稱的功能（其他用 usage.f.*） */
const FEATURE_KEYS = new Set(["body", "ask", "suggest", "qa", "chat", "doc", "assist", "cluster", "evolve", "clue", "tutor"]);

let range: Range = "7";
/** 只看這個來源（「kind:online」是整類服務）；null 是全部。預設跟著設定頁選的服務，三種服務分開算 */
let srcFilter: string | null = null;
/** 上次畫的時候設定頁選的是哪個服務（換了服務就改看那個服務的用量） */
let shownFor: SrcKind | null = null;

/** 本機的位址（主機:埠） */
const isLocalAddr = (where: string) => /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:|$)/.test(where);

/** 來源的名稱：Ollama、LM Studio（本機 1234 埠）、其他本機服務、線上服務的服務商（DeepSeek、OpenAI…；位址是本機時寫「本機」，例如 Strata） */
export function sourceName(src: string): string {
  if (src === "ollama") return "Ollama";
  if (src.startsWith("ollama:")) return `Ollama（${src.slice(7)}）`;
  if (src === "local:?") return tr("usage.src.oldLocal");
  if (src === "online:?") return tr("usage.src.oldOnline");
  if (src.startsWith("local:")) {
    const where = src.slice(6);
    return where.endsWith(":1234") ? `LM Studio（${where}）` : tr("usage.src.local", { where });
  }
  const where = src.replace(/^online:/, "");
  return isLocalAddr(where) ? tr("usage.src.local", { where }) : vendorOf(where);
}
/** 滑鼠移上去看到的完整來源（線上服務的主機） */
const sourceTip = (src: string) => src.replace(/^(online|local|ollama):/, "");
let file: UsageFile = { days: {} };
let host: HTMLElement | null = null;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const featureName = (f: string) => tr((FEATURE_KEYS.has(f) ? `pr.g.${f}` : ["organize", "rules", "test"].includes(f) ? `usage.f.${f}` : "usage.f.other") as Key);
const shortDay = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
const fmt = (r: UsageRow, n: number) => (r.est ? "≈" : "") + fmtTokens(n);

/** 畫在 el 裡（設定頁每次重畫後呼叫）；active：設定頁目前選的服務 */
export async function renderUsage(el: HTMLElement, active?: SrcKind): Promise<void> {
  host = el;
  if (active && active !== shownFor) {
    shownFor = active;
    srcFilter = `kind:${active}`;
  }
  try {
    file = await aiUsage.load();
  } catch {
    file = { days: {} };
  }
  draw();
}

function draw() {
  if (!host) return;
  const from = range === "all" ? null : daysAgo(range === "today" ? 0 : Number(range) - 1);
  const s = summarize(file, from, undefined, srcFilter);
  const rangeBtns = RANGES.map((r) => `<button type="button" data-urange="${r}"${r === range ? ' class="on"' : ""}>${tr(`usage.range.${r}` as Key)}</button>`).join("");
  let h = `<div class="au-head"><b>${tr("usage.title")}</b><span class="au-rng">${rangeBtns}</span><button type="button" class="au-clear" data-uclear>${tr("usage.clear")}</button></div>`;
  if (!s.bySource.length) {
    host.innerHTML = h + `<div class="au-empty">${tr("usage.empty")}</div><div class="ai-note">${tr("usage.note")}</div>`;
    return;
  }
  // 來源：全部／Ollama／LM Studio／線上服務分開算；同一類有好幾個來源（例如兩個線上服務）時，下面再分
  const sum = (srcs: { src: string }[]) => s.bySource.filter((x) => srcs.some((y) => y.src === x.src)).reduce((n, x) => n + tokensOf(x), 0);
  const chip = (src: string | null, name: string, n: number) =>
    `<button type="button" data-usrc="${esc(src ?? "")}"${src === srcFilter ? ' class="on"' : ""}${src && !src.startsWith("kind:") ? ` title="${esc(sourceTip(src))}"` : ""}>${esc(name)}<em>${fmtTokens(n)}</em></button>`;
  const kind = srcFilter ? (srcFilter.startsWith("kind:") ? (srcFilter.slice(5) as SrcKind) : kindOf(srcFilter)) : null;
  h +=
    `<div class="au-src"><span>${tr("usage.src")}</span>` +
    chip(null, tr("usage.src.all"), sum(s.bySource)) +
    PROVIDERS.map((k) => {
      const of = s.bySource.filter((x) => kindOf(x.src) === k);
      return of.length || k === kind ? chip(`kind:${k}`, providerName(k), sum(of)) : "";
    }).join("") +
    "</div>";
  const inKind = kind ? s.bySource.filter((x) => kindOf(x.src) === kind) : [];
  // 線上服務一律列出用了哪幾家（使用者可能會試好幾家）；其他類有兩個以上來源時才分
  if (inKind.length > 1 || (kind === "online" && inKind.length))
    h += `<div class="au-src au-sub"><span></span>${inKind.map((x) => chip(x.src, sourceName(x.src), tokensOf(x))).join("")}</div>`;
  if (!s.total.calls) {
    host.innerHTML = h + `<div class="au-empty">${tr("usage.kindEmpty", { name: kind ? providerName(kind) : "" })}</div><div class="ai-note">${tr("usage.note")}</div>`;
    return;
  }
  const tile = (label: string, value: string, sub = "") => `<div class="au-tile"><small>${label}</small><b>${value}</b>${sub ? `<em>${sub}</em>` : ""}</div>`;
  h +=
    '<div class="au-tiles">' +
    tile(tr("usage.total"), fmt(s.total, tokensOf(s.total)), tr("usage.calls", { n: s.total.calls.toLocaleString() })) +
    tile(tr("usage.prompt"), fmt(s.total, s.total.prompt)) +
    tile(tr("usage.completion"), fmt(s.total, s.total.completion)) +
    "</div>";

  // 每天的長條圖：輸入在下、輸出在上
  const days = s.byDay.slice(-MAX_BARS);
  if (days.length > 1) {
    const max = Math.max(...days.map(tokensOf), 1);
    h +=
      `<div class="au-chart"><div class="au-legend"><span><i class="in"></i>${tr("usage.prompt")}</span><span><i class="out"></i>${tr("usage.completion")}</span><span class="au-max">${tr("usage.peak", { n: fmtTokens(max) })}</span></div>` +
      '<div class="au-bars">' +
      days
        .map((d) => {
          const tip = tr("usage.dayTip", { day: shortDay(d.day), p: fmtTokens(d.prompt), c: fmtTokens(d.completion), n: d.calls });
          const hp = (d.prompt / max) * 100;
          const hc = (d.completion / max) * 100;
          return `<div class="au-col" title="${esc(tip)}"><i class="out" style="height:${hc}%"></i><i class="in" style="height:${hp}%"></i></div>`;
        })
        .join("") +
      `</div><div class="au-axis"><span>${shortDay(days[0].day)}</span><span>${shortDay(days[days.length - 1].day)}</span></div></div>`;
  }

  // 排行：依模型、依功能
  const list = (title: string, rows: { name: string; tag?: string; tip?: string; r: UsageRow }[]) => {
    const top = Math.max(...rows.map((x) => tokensOf(x.r)), 1);
    return (
      `<div class="au-list"><h5>${title}</h5>` +
      rows
        .map(
          (x) =>
            `<div class="au-row" title="${esc(tr("usage.rowTip", { p: fmtTokens(x.r.prompt), c: fmtTokens(x.r.completion), n: x.r.calls }))}">` +
            `<span class="au-name">${esc(x.name)}${x.tag ? `<i${x.tip ? ` title="${esc(x.tip)}"` : ""}>${esc(x.tag)}</i>` : ""}</span>` +
            `<span class="au-track"><i style="width:${(tokensOf(x.r) / top) * 100}%"></i></span>` +
            `<span class="au-val">${fmt(x.r, tokensOf(x.r))}</span></div>`,
        )
        .join("") +
      "</div>"
    );
  };
  h +=
    '<div class="au-two">' +
    list(
      tr("usage.byModel"),
      s.byModel.map((m) => ({ name: m.model, tag: sourceName(m.src), tip: sourceTip(m.src), r: m })),
    ) +
    list(
      tr("usage.byFeature"),
      s.byFeature.map((f) => ({ name: featureName(f.feature), r: f })),
    ) +
    "</div>" +
    (s.total.est ? `<div class="ai-note">${tr("usage.estNote", { n: s.total.est })}</div>` : "") +
    `<div class="ai-note">${tr("usage.note")}</div>`;
  host.innerHTML = h;
}

/** 設定頁的點擊（範圍、清除）；有處理時回傳 true */
export function usageClick(t: HTMLElement): boolean {
  const r = t.closest<HTMLElement>("[data-urange]")?.dataset.urange as Range | undefined;
  if (r) {
    range = r;
    draw();
    return true;
  }
  const src = t.closest<HTMLElement>("[data-usrc]")?.dataset.usrc;
  if (src !== undefined) {
    srcFilter = src || null;
    draw();
    return true;
  }
  if (t.closest("[data-uclear]")) {
    void (async () => {
      if (!(await ask({ title: tr("usage.clear"), msg: tr("usage.clear.msg"), ok: tr("usage.clear.ok"), danger: true }))) return;
      try {
        await aiUsage.clear();
        file = { days: {} };
        draw();
      } catch (e) {
        toast((e as Error).message);
      }
    })();
    return true;
  }
  return false;
}

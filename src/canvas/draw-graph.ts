/**
 * 畫出節點、連線與互動提示。外觀沿用舊版（單檔 HTML 的原型）。
 * 呼叫前 ctx 已經套用了視角變換。
 */
import { nodeLabel } from "../core/node-label";
import { DIRECTED, glyphOf, isFaded, isStruck } from "../core/problem";
import { drawBlockGlyph, hasBlockGlyph } from "./block-glyphs";
import { shapeBox, shapeOf, shapeReach } from "../graph/shape";
import { drawShape } from "./draw-shapes";
import { atlasCanvas, atlasPeek, atlasReset, atlasSlot } from "./label-atlas";
import { GRID, ZONE } from "../core/constants";
import { blockOf, isCenterCell, zoneKey } from "../graph/zones";
import type { GNode, Graph } from "../graph/model";
import { TIERS, tierName } from "../graph/tiers";
import type { Mode } from "../state/mode";
import { type Camera, type Point, toWorld } from "./camera";
import { col, hexA, nodeColor } from "./colors";
import type { CanvasPalette } from "../theme/themes";
import { t as tr } from "../i18n";

/** 問答結果：亮出用到的節點與推論路徑 */
export interface PathHighlight {
  nodes: Set<string>;
  path: string[];
  /** why[i]：為什麼從 path[i-1] 走到 path[i] */
  why: string[];
  /** 目前點開理由的線段（第 i 段連接 path[i] 與 path[i+1]）；null 表示沒有 */
  focus: number | null;
}

/** AI 草稿（邊答邊建圖）：畫成半透明的虛線節點與連結 */
export interface DraftDraw {
  nodes: { key: string; title: string; x: number; y: number; born: number; picked: boolean }[];
  links: { ax: number; ay: number; bx: number; by: number; born: number }[];
}

export interface DrawState {
  selectedId: string | null;
  hoverId: string | null;
  linkFirstId: string | null;
  /** 索引游標或索引滑鼠所指的節點，畫上虛線圈與箭頭 */
  markId: string | null;
  /** AI 助手的步驟按鈕所指的連結：畫成實線；cut（要移除）時中間畫紅色 ✕ */
  peekLinks: { a: string; b: string; cut: boolean }[];
  /** AI 助手的步驟按鈕所指的其他節點（一步動好幾個節點時；和 markId 一樣畫虛線圈） */
  peekIds: ReadonlySet<string> | null;
  /** AI 助手的步驟按鈕所指的格子或區塊（世界座標的方框，畫成虛線框） */
  peekRects: { x0: number; y0: number; x1: number; y1: number }[];
  /** 問答結果：亮出用到的節點與推論路徑，其他變暗；null 表示沒有 */
  highlight: PathHighlight | null;
  /** 激活的節點 */
  active: Set<string>;
  /** 多選的節點（右鍵框選，批量操作的對象） */
  picked: Set<string>;
  drafts: DraftDraw | null;
  /** 問答聚焦的範圍（節點 → 距離）；範圍外的節點變暗。null 表示沒有 */
  scope: Map<string, number> | null;
  /** 節點的 AI 建議狀態：分析中、有建議，或沒有（null） */
  aiMark: (id: string) => "busy" | "has" | null;
  mode: Mode;
  /** 滑鼠的世界座標 */
  pointer: Point;
  busy: boolean;
  /** 淺色風格（外形較簡潔、沒有光暈） */
  light: boolean;
  /** 主題的畫布顏色 */
  th: CanvasPalette;
  fx: boolean;
  /** 隱藏連結時（false）只畫選取、滑鼠所指節點的連結 */
  showLinks: boolean;
  meta: boolean;
}

const DARK = { shadow: "rgba(0,0,0,0.85)", fill: 0.18 };
const LIGHT = { shadow: null, fill: 0.1 };

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * 光暈、光點這些放射漸層，先畫成小圖（依顏色、大小、縮放快取），之後每一格只把小圖貼上去。
 * WebView2 的 GPU 程序處理漸層很耗 CPU：一格裡只要有一些漸層，GPU 程序就要用掉半個到一個核心
 * （每秒 60～120 格），和節點多少幾乎無關；貼小圖（drawImage）則很便宜。漸層很柔和，放大一點也看不出差別。
 */
// 小圖要轉成 ImageBitmap（只上傳到 GPU 一次）；直接貼小的 canvas，每次都要重新上傳，反而更慢
const sprites = new Map<string, ImageBitmap | null>();
function sprite(key: string, r: number, stops: [number, string][]): ImageBitmap | null {
  // 小圖的解析度跟著目前的縮放（取 2 的次方，縮放時不會一直重畫）
  const q = Math.min(8, 2 ** Math.ceil(Math.log2(Math.max(0.25, lod.m.a))));
  const k = `${key}|${q}`;
  const hit = sprites.get(k);
  if (hit !== undefined) return hit;
  const size = Math.max(2, Math.ceil(r * 2 * q));
  if (size > 1024 || typeof createImageBitmap !== "function") return null;
  if (sprites.size > 3000) {
    for (const b of sprites.values()) b?.close();
    sprites.clear();
  }
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const x = c.getContext("2d");
  if (!x) return null;
  const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) g.addColorStop(o, col);
  x.fillStyle = g;
  x.fillRect(0, 0, size, size);
  // 轉換完成前先直接畫漸層（null）
  sprites.set(k, null);
  createImageBitmap(c).then(
    (b) => (sprites.has(k) ? sprites.set(k, b) : b.close()),
    () => {},
  );
  return null;
}

/** 以 (x, y) 為中心、半徑 r 畫一個放射漸層（貼快取的小圖；太大時直接畫漸層） */
function glowAt(ctx: CanvasRenderingContext2D, key: string, x: number, y: number, r: number, stops: [number, string][]) {
  const img = sprite(key, r, stops);
  if (img) {
    ctx.drawImage(img, x - r, y - r, r * 2, r * 2);
    return;
  }
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  for (const [o, col] of stops) g.addColorStop(o, col);
  ctx.fillStyle = g;
  circle(ctx, x, y, r);
}

function ring(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.stroke();
}

/** 四個角的括號框，用在選取與固定標記。 */
function corners(ctx: CanvasRenderingContext2D, x: number, y: number, h: number, len: number) {
  ctx.beginPath();
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const cx = x + sx * h;
    const cy = y + sy * h;
    ctx.moveTo(cx - sx * len, cy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx, cy - sy * len);
  }
  ctx.stroke();
}

/**
 * 這一格畫面的細節程度（節點很多又縮小時降低細節，見 lodFor）。
 * 畫面外的節點與連線不畫；dense 時省掉光暈、脈衝圈、文字陰影這些每個節點都要算的效果。
 */
export interface Lod {
  /** 可見範圍（世界座標，已含邊界） */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** 可見的節點多、又縮小：省掉逐點的特效 */
  dense: boolean;
  /** 節點名稱太小看不到時不畫 */
  labels: boolean;
  /** 名稱下方的編號與等級 */
  meta: boolean;
  /** 文字陰影 */
  shadow: boolean;
  /** 這一格的視角變換（名稱改在螢幕座標上畫，見 drawNode） */
  m: { a: number; d: number; e: number; f: number };
}

/** 可見節點超過這個數量、而且縮放小於 DENSE_ZOOM 時，進入 dense 模式 */
export const DENSE_COUNT = 300;
export const DENSE_ZOOM = 0.6;

/** 依縮放與可見節點數決定細節（純函式，方便測試）：字的螢幕大小低於門檻就不畫 */
export function lodFor(z: number, visible: number): Pick<Lod, "dense" | "labels" | "meta" | "shadow"> {
  const dense = visible > DENSE_COUNT && z < DENSE_ZOOM;
  // dense 時名稱小於 7 px 就讀不出來，不畫（幾千個名稱每格都要畫，又是縮放時最花時間的部分）
  return { dense, labels: 12 * z >= (dense ? 7 : 3), meta: 10 * z >= 4, shadow: !dense && 12 * z >= 6 };
}

let lod: Lod = { x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity, dense: false, labels: true, meta: true, shadow: true, m: { a: 1, d: 1, e: 0, f: 0 } };

/**
 * 名稱的字用的縮放（裝置像素／世界單位）。縮放進行中維持原本的大小，停下來 LABEL_SETTLE 毫秒後才換成新的：
 * 字跳到新的像素大小時，瀏覽器要重新產生畫面上所有中文字的字形（幾千個名稱時一格要 100 ms 以上），
 * 放在畫面靜止時做，縮放的動畫才不會卡一下。位置照樣跟著節點，只有字的大小晚一點跟上。
 */
const LABEL_SETTLE = 200;
let labelScale = 0;
let prevScale = 0;
let scaleChangedAt = 0;
function updateLabelScale(a: number, t: number) {
  if (a !== prevScale) {
    prevScale = a;
    scaleChangedAt = t;
  }
  // 差太多（例如切換分頁、一次跳很遠）就直接換，不然字會大小不對太久
  const far = labelScale > 0 && (a / labelScale > 2 || labelScale / a > 2);
  if (!labelScale || far || t - scaleChangedAt >= LABEL_SETTLE) {
    // 字的大小換了：圖集裡舊大小的名稱用不到了
    if (labelScale !== a) atlasReset();
    labelScale = a;
  }
}
/** 名稱的字在螢幕上的大小（整數像素，用縮放前的比例） */
const devicePx = (px: number) => Math.max(1, Math.round(px * labelScale));
/** 上一次設定的字型（ctx.font 每次設定都要解析字串，很花時間） */
let lastFont = "";
function setFont(ctx: CanvasRenderingContext2D, f: string) {
  if (f !== lastFont) {
    ctx.font = f;
    lastFont = f;
  }
}

const visibleIn = (n: GNode, pad: number) => n.x + pad >= lod.x0 && n.x - pad <= lod.x1 && n.y + pad >= lod.y0 && n.y - pad <= lod.y1;

export function drawGraph(ctx: CanvasRenderingContext2D, g: Graph, cam: Camera, t: number, s: DrawState): void {
  // 可見範圍：多留一些邊界，節點的光暈與名稱在邊緣時不會被切掉
  const a = toWorld(cam, 0, 0);
  const b = toWorld(cam, ctx.canvas.clientWidth, ctx.canvas.clientHeight);
  const pad = 140;
  lod = { ...lod, x0: a.x - pad, y0: a.y - pad, x1: b.x + pad, y1: b.y + pad };
  const shown = g.nodes.filter((n) => visibleIn(n, 0));
  lod = { ...lod, ...lodFor(cam.z, shown.length), m: ctx.getTransform() };
  updateLabelScale(lod.m.a, t);
  lastFont = "";
  drawZones(ctx, g, cam, s);
  if (s.mode === "edit" && !s.selectedId && !s.busy) drawZoneHints(ctx, g, cam, s);
  if (s.mode === "edit" && s.selectedId && !s.hoverId && !s.busy) drawCellHint(ctx, g, cam, s);
  const hl = s.highlight;
  if (hl) ctx.globalAlpha = 0.18;
  drawLinks(ctx, g, t, s);
  ctx.globalAlpha = 1;
  if (hl) drawPath(ctx, g, t, s, hl);
  drawPending(ctx, g, t, s);
  for (const r of s.peekRects) drawPeekRect(ctx, cam, s, r);
  for (const pl of s.peekLinks) drawPeekLine(ctx, g, cam, s, pl);
  for (const n of shown) {
    const dim = hl ? !hl.nodes.has(n.data.id) : !!s.scope && !s.scope.has(n.data.id);
    // 放棄的問題、試過無效的解法也變淡
    const alpha = (dim ? (hl ? 0.22 : 0.3) : 1) * (isFaded(n.data) ? 0.45 : 1);
    if (alpha < 1) ctx.globalAlpha = alpha;
    drawNode(ctx, n, t, s);
    ctx.globalAlpha = 1;
  }
  if (s.picked.size) drawPicked(ctx, g, s);
  if (s.active.size) drawActive(ctx, g, t, s);
  if (s.drafts) drawDrafts(ctx, t, s, s.drafts);
  if (hl) drawPathBadges(ctx, g, s, hl);
  if (hl && hl.focus != null) drawStepLabel(ctx, g, cam, s, hl, hl.focus);
  for (const pl of s.peekLinks) if (pl.cut) drawPeekCut(ctx, g, cam, s, pl);
}

/** AI 助手要動的格子或區塊：虛線框加淡淡的底色（線寬不隨縮放改變） */
function drawPeekRect(ctx: CanvasRenderingContext2D, cam: Camera, s: DrawState, r: { x0: number; y0: number; x1: number; y1: number }) {
  const k = 1 / cam.z;
  ctx.save();
  ctx.fillStyle = s.th.markFill;
  ctx.fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
  ctx.strokeStyle = s.th.mark;
  ctx.lineWidth = 2.5 * k;
  ctx.setLineDash([8 * k, 6 * k]);
  ctx.strokeRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
  ctx.restore();
}

/** AI 助手要動的連結：兩端之間畫一條實線（粗細不隨縮放改變），比一般連結醒目 */
function drawPeekLine(ctx: CanvasRenderingContext2D, g: Graph, cam: Camera, s: DrawState, pl: { a: string; b: string }) {
  const a = g.get(pl.a);
  const b = g.get(pl.b);
  if (!a || !b) return;
  const k = 1 / cam.z;
  ctx.save();
  ctx.lineCap = "round";
  // 先畫一圈深色外框，淺色背景上也看得清楚
  ctx.strokeStyle = s.light ? "rgba(255,255,255,0.9)" : "rgba(0,0,0,0.55)";
  ctx.lineWidth = 7 * k;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
  ctx.strokeStyle = s.light ? "#1d2a36" : "#ffffff";
  ctx.lineWidth = 3.5 * k;
  ctx.stroke();
  ctx.restore();
}

/** 要移除的連結：在中點畫紅色 ✕（大小不隨縮放改變） */
function drawPeekCut(ctx: CanvasRenderingContext2D, g: Graph, cam: Camera, s: DrawState, pl: { a: string; b: string }) {
  const a = g.get(pl.a);
  const b = g.get(pl.b);
  if (!a || !b) return;
  const k = 1 / cam.z;
  const x = (a.x + b.x) / 2;
  const y = (a.y + b.y) / 2;
  const r = 13 * k;
  const d = 6 * k;
  ctx.save();
  ctx.fillStyle = s.light ? "#ffffff" : "rgba(10,14,20,0.92)";
  ctx.strokeStyle = s.th.danger;
  ctx.lineWidth = 2 * k;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.lineWidth = 3.2 * k;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x - d, y - d);
  ctx.lineTo(x + d, y + d);
  ctx.moveTo(x + d, y - d);
  ctx.lineTo(x - d, y + d);
  ctx.stroke();
  ctx.restore();
}

/** 點開的線段：在中點畫出這一步的理由（字的大小不隨縮放改變）。 */
function drawStepLabel(ctx: CanvasRenderingContext2D, g: Graph, cam: Camera, s: DrawState, hl: PathHighlight, i: number) {
  const a = g.get(hl.path[i]);
  const b = g.get(hl.path[i + 1]);
  const why = hl.why[i + 1];
  if (!a || !b || !why) return;
  const k = 1 / cam.z;
  const gold = s.th.gold;
  const text = why.length > 26 ? why.slice(0, 25) + "…" : why;
  ctx.save();
  ctx.font = `${13 * k}px "Noto Sans TC", sans-serif`;
  const w = ctx.measureText(text).width + 20 * k;
  const h = 26 * k;
  const x = (a.x + b.x) / 2 - w / 2;
  const y = (a.y + b.y) / 2 - h - 10 * k;
  ctx.fillStyle = s.th.goldBg;
  ctx.strokeStyle = gold;
  ctx.lineWidth = 1.5 * k;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 5 * k);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = s.th.goldText;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + w / 2, y + h / 2 + 0.5 * k);
  ctx.restore();
}

/** 草稿：連結從一端長到另一端；節點彈出、放出脈衝圈與粒子，之後保持呼吸般的虛線外框。 */
function drawDrafts(ctx: CanvasRenderingContext2D, t: number, s: DrawState, d: DraftDraw) {
  const c = s.th.draft;
  for (const l of d.links) {
    const p = Math.min(1, Math.max(0, (t - l.born) / 500));
    if (p <= 0) continue;
    ctx.save();
    if (s.fx && !s.light) {
      ctx.shadowColor = c;
      ctx.shadowBlur = 8;
    }
    ctx.strokeStyle = hexA(c, 0.75);
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 6]);
    ctx.lineDashOffset = s.fx ? -t * 0.03 : 0;
    ctx.beginPath();
    ctx.moveTo(l.ax, l.ay);
    ctx.lineTo(l.ax + (l.bx - l.ax) * p, l.ay + (l.by - l.ay) * p);
    ctx.stroke();
    ctx.restore();
  }
  for (const n of d.nodes) {
    const age = t - n.born;
    // 彈出：稍微超過再縮回
    const k = Math.min(1, age / 600);
    const scale = k >= 1 ? 1 : 1 + 2.2 * Math.pow(k - 1, 3) + 1.2 * Math.pow(k - 1, 2);
    const r = 16 * Math.max(0.05, scale);
    if (age < 1100) {
      const q = age / 1100;
      ctx.strokeStyle = hexA(c, 0.8 * (1 - q));
      ctx.lineWidth = 3 * (1 - q) + 0.5;
      ring(ctx, n.x, n.y, r + q * 70);
      if (s.fx) {
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2 + n.born * 0.001;
          const dist = r + q * (50 + (i % 3) * 18);
          ctx.fillStyle = hexA(c, 0.9 * (1 - q));
          circle(ctx, n.x + Math.cos(a) * dist, n.y + Math.sin(a) * dist, 2.2 * (1 - q) + 0.6);
        }
      }
    }
    const breath = s.fx ? (Math.sin(t * 0.004 + n.born) + 1) / 2 : 0.5;
    ctx.fillStyle = hexA(c, 0.12 + breath * 0.08);
    circle(ctx, n.x, n.y, r);
    ctx.save();
    ctx.strokeStyle = hexA(c, n.picked ? 1 : 0.85);
    ctx.lineWidth = n.picked ? 3 : 2;
    if (!n.picked) ctx.setLineDash([5, 4]);
    ring(ctx, n.x, n.y, r);
    ctx.restore();
    ctx.fillStyle = c;
    circle(ctx, n.x, n.y, 3.5 * Math.max(0.05, scale));
    if (k >= 0.5) {
      ctx.globalAlpha = Math.min(1, (k - 0.5) * 2);
      ctx.font = '600 13px "Noto Sans TC", sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = s.th.draftText;
      const title = n.title.length > 14 ? n.title.slice(0, 13) + "…" : n.title;
      ctx.fillText(title, n.x, n.y + r + 18);
      ctx.font = '10px "Share Tech Mono", monospace';
      ctx.fillStyle = hexA(c, 0.9);
      ctx.fillText(tr("graph.draft"), n.x, n.y + r + 32);
      ctx.globalAlpha = 1;
    }
  }
}

/** 多選的節點：紅色（主色偏紅時是綠色）的實線圈，左上角標上 ✓（和激活的虛線圈分得開）。 */
function drawPicked(ctx: CanvasRenderingContext2D, g: Graph, s: DrawState) {
  const c = s.th.pick;
  for (const id of s.picked) {
    const n = g.get(id);
    if (!n) continue;
    const r = shapeReach(n.data.type, n.rr) + 9;
    ctx.save();
    ctx.strokeStyle = c;
    ctx.lineWidth = 2;
    ctx.fillStyle = hexA(c, 0.1);
    ring(ctx, n.x, n.y, r);
    ctx.fill();
    ctx.restore();
    const bx = n.x - r * 0.72;
    const by = n.y - r * 0.72;
    ctx.fillStyle = c;
    circle(ctx, bx, by, 7);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 9px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("✓", bx, by + 0.5);
    ctx.textBaseline = "alphabetic";
  }
}

/** 激活標記裡的閃電（24×24 座標） */
let bolt: Path2D | null = null;

/** 激活的節點：紫色的旋轉虛線圈，右上角標上 ⚡。 */
function drawActive(ctx: CanvasRenderingContext2D, g: Graph, t: number, s: DrawState) {
  const c = s.th.ai;
  for (const id of s.active) {
    const n = g.get(id);
    if (!n) continue;
    const r = shapeReach(n.data.type, n.rr) + 15;
    ctx.save();
    if (s.fx && !s.light) {
      ctx.shadowColor = c;
      ctx.shadowBlur = 10;
    }
    ctx.strokeStyle = c;
    ctx.lineWidth = 2.2;
    ctx.setLineDash([9, 6]);
    ctx.lineDashOffset = s.fx ? -t * 0.02 : 0;
    ring(ctx, n.x, n.y, r);
    ctx.restore();
    const bx = n.x + r * 0.72;
    const by = n.y - r * 0.72;
    ctx.fillStyle = c;
    circle(ctx, bx, by, 8);
    // 閃電（和介面的 ⚡ 圖示同一個形狀，ui/glyphs.ts）
    ctx.fillStyle = "#ffffff";
    ctx.save();
    ctx.translate(bx - 6, by - 6);
    ctx.scale(0.5, 0.5);
    ctx.fill((bolt ??= new Path2D("M13.5 2.5L5 13.5h6l-1.5 8 8.5-11h-6z")));
    ctx.restore();
  }
}

/** 推論路徑：依序連起來的粗線（有關係的畫實線，沒有的畫虛線）。 */
function drawPath(ctx: CanvasRenderingContext2D, g: Graph, t: number, s: DrawState, hl: PathHighlight) {
  const { path } = hl;
  const gold = s.th.gold;
  for (let i = 0; i + 1 < path.length; i++) {
    const a = g.get(path[i]);
    const b = g.get(path[i + 1]);
    if (!a || !b) continue;
    const linked = !!g.linkBetween(a.data.id, b.data.id);
    ctx.save();
    if (s.fx && !s.light) {
      ctx.shadowColor = gold;
      ctx.shadowBlur = 12;
    }
    ctx.strokeStyle = hexA(gold, 0.95);
    ctx.lineWidth = hl.focus === i ? 7 : 4;
    if (!linked) {
      ctx.setLineDash([10, 8]);
      ctx.lineDashOffset = s.fx ? -t * 0.04 : 0;
    }
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.restore();
    // 有理由的線段在中點畫一顆菱形，提示可以點開
    if (hl.why[i + 1] && hl.focus !== i) {
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      ctx.fillStyle = gold;
      ctx.beginPath();
      ctx.moveTo(mx, my - 7);
      ctx.lineTo(mx + 7, my);
      ctx.lineTo(mx, my + 7);
      ctx.lineTo(mx - 7, my);
      ctx.closePath();
      ctx.fill();
    }
  }
}

/** 亮起來的節點加上外圈；路徑上的節點標上順序號碼。 */
function drawPathBadges(ctx: CanvasRenderingContext2D, g: Graph, s: DrawState, hl: PathHighlight) {
  const gold = s.th.gold;
  for (const id of hl.nodes) {
    const n = g.get(id);
    if (!n) continue;
    ctx.strokeStyle = hexA(gold, 0.9);
    ctx.lineWidth = 2;
    ring(ctx, n.x, n.y, shapeReach(n.data.type, n.rr) + 9);
  }
  hl.path.forEach((id, i) => {
    const n = g.get(id);
    if (!n) return;
    const x = n.x - shapeReach(n.data.type, n.rr) - 10;
    const y = n.y - shapeReach(n.data.type, n.rr) - 10;
    ctx.fillStyle = gold;
    circle(ctx, x, y, 9);
    ctx.fillStyle = s.light ? "#ffffff" : s.th.goldBg;
    ctx.font = 'bold 11px "Share Tech Mono", monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(i + 1), x, y + 0.5);
  });
  ctx.textBaseline = "alphabetic";
}

/** 上色的區塊：淡淡的底色，和不同色的相鄰區塊之間畫邊線。 */
function drawZones(ctx: CanvasRenderingContext2D, g: Graph, cam: Camera, s: DrawState) {
  for (const [key, raw] of g.zones) {
    const [bx, by] = key.split(",").map(Number);
    const c = col(raw, s.light);
    const x = bx * ZONE;
    const y = by * ZONE;
    ctx.fillStyle = hexA(c, s.light ? 0.1 : 0.075);
    ctx.fillRect(x, y, ZONE, ZONE);
    ctx.strokeStyle = hexA(c, 0.5);
    ctx.lineWidth = 1.5 / cam.z;
    ctx.beginPath();
    if (g.zones.get(zoneKey(bx, by - 1)) !== raw) {
      ctx.moveTo(x, y);
      ctx.lineTo(x + ZONE, y);
    }
    if (g.zones.get(zoneKey(bx, by + 1)) !== raw) {
      ctx.moveTo(x, y + ZONE);
      ctx.lineTo(x + ZONE, y + ZONE);
    }
    if (g.zones.get(zoneKey(bx - 1, by)) !== raw) {
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + ZONE);
    }
    if (g.zones.get(zoneKey(bx + 1, by)) !== raw) {
      ctx.moveTo(x + ZONE, y);
      ctx.lineTo(x + ZONE, y + ZONE);
    }
    ctx.stroke();
  }
}

/** 編輯模式、沒有選取節點時：每個區塊中心畫小菱形；滑鼠在中心格上時框出整個區塊。 */
function drawZoneHints(ctx: CanvasRenderingContext2D, g: Graph, cam: Camera, s: DrawState) {
  const a = toWorld(cam, 0, 0);
  const b = toWorld(cam, ctx.canvas.clientWidth, ctx.canvas.clientHeight);
  const hint = s.th.hint;
  if (ZONE * cam.z >= 70) {
    ctx.fillStyle = hint;
    const d = 3.5 / Math.max(cam.z, 0.6);
    for (let bx = Math.floor(a.x / ZONE); bx * ZONE <= b.x; bx++)
      for (let by = Math.floor(a.y / ZONE); by * ZONE <= b.y; by++) {
        const cx = bx * ZONE + ZONE / 2;
        const cy = by * ZONE + ZONE / 2;
        ctx.beginPath();
        ctx.moveTo(cx, cy - d);
        ctx.lineTo(cx + d, cy);
        ctx.lineTo(cx, cy + d);
        ctx.lineTo(cx - d, cy);
        ctx.closePath();
        ctx.fill();
      }
  }
  if (s.hoverId || !isCenterCell(s.pointer.x, s.pointer.y)) return;
  const { bx, by } = blockOf(s.pointer.x, s.pointer.y);
  const x = bx * ZONE;
  const y = by * ZONE;
  const raw = g.zones.get(zoneKey(bx, by));
  const c = raw ? col(raw, s.light) : s.th.accent;
  ctx.setLineDash([6 / cam.z, 6 / cam.z]);
  ctx.strokeStyle = hexA(c, 0.7);
  ctx.lineWidth = 1.2 / cam.z;
  ctx.strokeRect(x, y, ZONE, ZONE);
  ctx.setLineDash([]);
  ctx.fillStyle = hexA(c, 0.16);
  ctx.fillRect(x + GRID * 2, y + GRID * 2, GRID, GRID);
  ctx.strokeStyle = hexA(c, 0.85);
  ctx.strokeRect(x + GRID * 2, y + GRID * 2, GRID, GRID);
}

/** 編輯模式下選取了節點時，標出滑鼠所在的格子（點下去就會固定到這格）。 */
function drawCellHint(ctx: CanvasRenderingContext2D, g: Graph, cam: Camera, s: DrawState) {
  const n = g.get(s.selectedId);
  if (!n) return;
  const cx = Math.floor(s.pointer.x / GRID) * GRID;
  const cy = Math.floor(s.pointer.y / GRID) * GRID;
  const c = col(nodeColor(n.data), s.light);
  ctx.fillStyle = hexA(c, 0.1);
  ctx.fillRect(cx, cy, GRID, GRID);
  ctx.strokeStyle = hexA(c, 0.6);
  ctx.lineWidth = 1.2 / cam.z;
  ctx.strokeRect(cx, cy, GRID, GRID);
}

/** 兩個顏色之間的顏色（f：0 = a、1 = b），回傳 rgba 字串 */
const rgbOf = new Map<string, [number, number, number]>();
function mixA(a: string, b: string, f: number, alpha: number): string {
  const p = (h: string) => {
    let v = rgbOf.get(h);
    if (!v) {
      v = [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
      rgbOf.set(h, v);
    }
    return v;
  };
  const x = p(a);
  const y = p(b);
  return `rgba(${Math.round(x[0] + (y[0] - x[0]) * f)},${Math.round(x[1] + (y[1] - x[1]) * f)},${Math.round(x[2] + (y[2] - x[2]) * f)},${alpha})`;
}

/** 連線分成幾段漸變的顏色：依螢幕上的長度，每段約 24 px，最多 8 段 */
const LINK_SEG_PX = 24;
const LINK_SEG_MAX = 8;

function drawLinks(ctx: CanvasRenderingContext2D, g: Graph, t: number, s: DrawState) {
  // 隱藏連結：只留選取、滑鼠所指節點的連結（看得到它連到哪裡）
  const only = s.showLinks ? null : [s.selectedId, s.hoverId].filter((x): x is string => !!x);
  if (only && !only.length) return;
  // 連線的顏色從一端漸變到另一端：分成幾段單色，同顏色的線段放在一起畫（見下方的合成方式）。
  // 每條線各用一個漸層（createLinearGradient）時，WebView2 的 GPU 程序每秒要處理上萬個漸層，很耗 CPU。
  const segs = new Map<string, number[]>();
  const dots: { x: number; y: number; c: string; a: number }[] = [];
  // 有方向的關係：終點那一端畫箭頭（同顏色的一起畫）
  const heads = new Map<string, number[]>();
  for (const l of g.links) {
    if (only && !only.includes(l.data.from_id) && !only.includes(l.data.to_id)) continue;
    const a = g.get(l.data.from_id);
    const b = g.get(l.data.to_id);
    if (!a || !b) continue;
    // 兩端都在可見範圍同一側外面：整條線看不到
    if ((a.x < lod.x0 && b.x < lod.x0) || (a.x > lod.x1 && b.x > lod.x1) || (a.y < lod.y0 && b.y < lod.y0) || (a.y > lod.y1 && b.y > lod.y1)) continue;
    const ca = col(nodeColor(a.data), s.light);
    const cb = col(nodeColor(b.data), s.light);
    const alpha = (s.light ? 0.7 : 0.55) * Math.min(a.scale, b.scale);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const k = ca === cb ? 1 : Math.max(1, Math.min(LINK_SEG_MAX, Math.round((Math.hypot(dx, dy) * lod.m.a) / LINK_SEG_PX)));
    for (let i = 0; i < k; i++) {
      const key = mixA(ca, cb, k === 1 ? 0 : Math.round(((i + 0.5) / k) * 16) / 16, alpha);
      let arr = segs.get(key);
      if (!arr) segs.set(key, (arr = []));
      arr.push(a.x + (dx * i) / k, a.y + (dy * i) / k, a.x + (dx * (i + 1)) / k, a.y + (dy * (i + 1)) / k);
    }
    if (DIRECTED.has(l.data.type)) {
      const len = Math.hypot(dx, dy);
      const gap = shapeReach(b.data.type, b.rr * b.scale) + 5;
      if (len > gap + 12) {
        const ux = dx / len;
        const uy = dy / len;
        const tx = b.x - ux * gap;
        const ty = b.y - uy * gap;
        const key = hexA(cb, Math.min(1, alpha * 1.6));
        let arr = heads.get(key);
        if (!arr) heads.set(key, (arr = []));
        arr.push(tx, ty, tx - ux * 11 - uy * 5, ty - uy * 11 + ux * 5, tx - ux * 11 + uy * 5, ty - uy * 11 - ux * 5);
      }
    }
    if (!s.fx) continue;

    // 沿著連線流動的光點（畫在線的上面）
    for (let j = 0; j < 2; j++) {
      const p = (t * l.speed + l.phase + j * 0.5) % 1;
      dots.push({ x: a.x + dx * p, y: a.y + dy * p, c: ca, a: alpha });
    }
  }
  ctx.lineWidth = 1.4;
  // 同顏色的線段：縮小看很多節點時合成一個路徑畫（呼叫次數少）；其他時候每段各畫一次。
  // 合成的半透明路徑放大時會蓋住大片畫面，GPU 程序要處理整片範圍，放大到 300% 時只剩約 30 fps
  const split = !lod.dense;
  for (const [c, arr] of segs) {
    ctx.strokeStyle = c;
    ctx.beginPath();
    for (let i = 0; i < arr.length; i += 4) {
      if (split && i) {
        ctx.stroke();
        ctx.beginPath();
      }
      ctx.moveTo(arr[i], arr[i + 1]);
      ctx.lineTo(arr[i + 2], arr[i + 3]);
    }
    ctx.stroke();
  }
  for (const [c, arr] of heads) {
    ctx.fillStyle = c;
    ctx.beginPath();
    for (let i = 0; i < arr.length; i += 6) {
      ctx.moveTo(arr[i], arr[i + 1]);
      ctx.lineTo(arr[i + 2], arr[i + 3]);
      ctx.lineTo(arr[i + 4], arr[i + 5]);
      ctx.closePath();
    }
    ctx.fill();
  }
  // 縮得很小時光點只有幾個像素，看不出漸層：同顏色的合成一次畫成小圓點
  if (!s.light && 7 * lod.m.a < 5) {
    const byColor = new Map<string, typeof dots>();
    for (const d of dots) {
      const key = hexA(d.c, Math.round(0.6 * d.a * 100) / 100);
      let arr = byColor.get(key);
      if (!arr) byColor.set(key, (arr = []));
      arr.push(d);
    }
    for (const [c, arr] of byColor) {
      ctx.fillStyle = c;
      ctx.beginPath();
      for (const d of arr) {
        ctx.moveTo(d.x + 3, d.y);
        ctx.arc(d.x, d.y, 3, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    return;
  }
  for (const d of dots) {
    if (s.light) {
      ctx.fillStyle = hexA(d.c, 0.8 * d.a);
      circle(ctx, d.x, d.y, 2.4);
      continue;
    }
    const pa = Math.round(d.a * 100) / 100;
    glowAt(ctx, `p${d.c}${pa}`, d.x, d.y, 7, [
      [0, `rgba(255,255,255,${0.85 * pa})`],
      [0.4, hexA(d.c, 0.5 * pa)],
      [1, "rgba(0,0,0,0)"],
    ]);
  }
}

/** 連結模式：從第一個節點拉一條虛線到滑鼠位置。 */
function drawPending(ctx: CanvasRenderingContext2D, g: Graph, t: number, s: DrawState) {
  const n = s.mode === "link" ? g.get(s.linkFirstId) : undefined;
  if (!n) return;
  ctx.setLineDash([6, 6]);
  ctx.lineDashOffset = s.fx ? -t * 0.05 : 0;
  ctx.strokeStyle = s.th.link;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(n.x, n.y);
  ctx.lineTo(s.pointer.x, s.pointer.y);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineWidth = 1.2;
  ring(ctx, s.pointer.x, s.pointer.y, 8);
}

function drawTierFx(ctx: CanvasRenderingContext2D, n: GNode, r: number, t: number, s: DrawState) {
  const def = TIERS[n.tier];
  if (!def.color) return;
  const tc = col(def.color, s.light);
  ctx.strokeStyle = hexA(tc, s.fx ? 0.28 : 0.5);
  ctx.lineWidth = 1;
  ring(ctx, n.x, n.y, r + (s.fx ? 12 : 7));
  if (!s.fx) return;
  if (n.tier >= 2) {
    const rot = t * 0.0009 + n.phase;
    ctx.strokeStyle = hexA(tc, 0.75);
    ctx.lineWidth = 1.8;
    for (let i = 0; i < 2; i++) {
      ctx.beginPath();
      ctx.arc(n.x, n.y, r + 12, rot + i * Math.PI, rot + i * Math.PI + 0.9);
      ctx.stroke();
    }
  }
  if (n.tier >= 3) {
    const breath = (Math.sin(t * 0.0025 + n.phase) + 1) / 2;
    const ga = s.light ? 0.5 : 1;
    const hg = ctx.createRadialGradient(n.x, n.y, r, n.x, n.y, r * 5);
    hg.addColorStop(0, hexA(tc, (0.1 + breath * 0.06) * ga));
    hg.addColorStop(1, hexA(tc, 0));
    ctx.fillStyle = hg;
    circle(ctx, n.x, n.y, r * 5);
    for (let k = 0; k < 3; k++) {
      const ang = -t * 0.0014 + n.phase + (k * Math.PI * 2) / 3;
      const ox = n.x + Math.cos(ang) * (r + 19);
      const oy = n.y + Math.sin(ang) * (r + 19) * 0.92;
      ctx.fillStyle = s.light ? hexA(tc, 0.9) : "rgba(255,255,255,0.9)";
      circle(ctx, ox, oy, 1.6);
      ctx.fillStyle = hexA(tc, 0.35 * ga);
      circle(ctx, ox, oy, 4);
    }
  }
}

/** 索引預覽的標記：虛線圈加上方跳動的箭頭。 */
function drawMark(ctx: CanvasRenderingContext2D, n: GNode, r: number, t: number, s: DrawState) {
  const mc = s.th.mark;
  const mr = r + (n.tier ? (s.fx ? 18 : 12) : 10) + 2;
  ctx.save();
  ctx.fillStyle = s.th.markFill;
  circle(ctx, n.x, n.y, mr);
  ctx.strokeStyle = mc;
  ctx.lineWidth = 2;
  ctx.setLineDash([7, 5]);
  ctx.lineDashOffset = s.fx ? -t * 0.03 : 0;
  ring(ctx, n.x, n.y, mr);
  ctx.setLineDash([]);
  const ty = n.y - mr - 6 + (s.fx ? Math.sin(t * 0.008) * 3 : 0);
  ctx.fillStyle = mc;
  ctx.beginPath();
  ctx.moveTo(n.x, ty);
  ctx.lineTo(n.x - 8, ty - 12);
  ctx.lineTo(n.x + 8, ty - 12);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawNode(ctx: CanvasRenderingContext2D, n: GNode, t: number, s: DrawState) {
  const th = s.light ? LIGHT : DARK;
  const c = col(nodeColor(n.data), s.light);
  const hovered = n.data.id === s.hoverId;
  const selected = n.data.id === s.selectedId;
  const r = n.rr * n.scale * (hovered ? 1.15 : 1);
  if (r <= 0.1) return;
  const tier = n.tier;
  // 文件節點是 A4 紙、程式碼節點是終端機；光暈、選取框、標籤位置都依外形的大小
  const shape = shapeOf(n.data.type);
  const box = shapeBox(shape, r);
  const reach = Math.max(box.hw, box.hh);

  if (s.fx && !lod.dense) {
    const ga = s.light ? 0.45 : 1;
    // 半徑取到 0.5 px，同樣大小的節點共用一個漸層
    const gr = Math.round(r * (3.4 + tier * 0.35) * 2) / 2;
    glowAt(ctx, `g${c}${tier}${ga}|${gr}`, n.x, n.y, gr, [
      [0, hexA(c, (0.3 + tier * 0.05) * ga)],
      [0.5, hexA(c, (0.1 + tier * 0.02) * ga)],
      [1, hexA(c, 0)],
    ]);
  }

  drawTierFx(ctx, n, reach, t, s);

  if (n.data.pinned && !selected) {
    ctx.strokeStyle = hexA(c, 0.7);
    ctx.lineWidth = 1.4;
    corners(ctx, n.x, n.y, Math.max(GRID / 2, reach + 6), 7);
  }

  if (s.fx) {
    const age = t - n.spawnAt;
    if (age > 0 && age < 700) {
      const p = age / 700;
      ctx.strokeStyle = hexA(c, (1 - p) * 0.8);
      ctx.lineWidth = 2;
      ring(ctx, n.x, n.y, reach + p * 34);
    }
    const pulse = (Math.sin(t * 0.002 + n.phase) + 1) / 2;
    if (!lod.dense) {
    ctx.strokeStyle = hexA(c, 0.35 * (1 - pulse));
    ctx.lineWidth = 1.5;
    ring(ctx, n.x, n.y, reach + 3 + pulse * 7);
    }
  }

  if (shape !== "circle") {
    drawShape(ctx, shape, n.x, n.y, r, n.data.body, t, { c, light: s.light, fx: s.fx, tier, th: s.th, dense: lod.dense });
    lastFont = "";
  }
  else {
    if (s.light) {
      ctx.fillStyle = "#ffffff";
      circle(ctx, n.x, n.y, r);
    }
    ctx.fillStyle = hexA(c, th.fill + tier * 0.04);
    circle(ctx, n.x, n.y, r);
    ctx.strokeStyle = hexA(c, 0.95);
    ctx.lineWidth = 1.8 + tier * 0.3;
    ring(ctx, n.x, n.y, r);

    // 問題、原因、解法：中央畫符號（? ! ➜ ✓ …），取代中心的光點
    const glyph = glyphOf(n.data);
    if (glyph && hasBlockGlyph(glyph)) {
      // ? ! 用方塊風格的圖形（白色本體＋右下的陰影），扁一點、細一點
      drawBlockGlyph(ctx, glyph, n.x, n.y, r * 0.95, s.light ? c : "#ffffff", s.light ? "rgba(0,0,0,0.22)" : "rgba(0,0,0,0.45)");
    } else if (glyph) {
      ctx.fillStyle = s.light ? c : "#ffffff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      setFont(ctx, `700 ${Math.max(6, Math.round(r * 1.15))}px "Segoe UI Symbol", "Segoe UI", sans-serif`);
      if (!s.light && !lod.dense) {
        ctx.shadowColor = c;
        ctx.shadowBlur = 8;
      }
      ctx.fillText(glyph, n.x, n.y + r * 0.04);
      ctx.shadowBlur = 0;
      ctx.textBaseline = "alphabetic";
    } else if (s.fx && !s.light && !lod.dense) {
      const cr = Math.round(r * 0.6 * 4) / 4;
      glowAt(ctx, `c${c}|${cr}`, n.x, n.y, cr, [
        [0, "rgba(255,255,255,0.95)"],
        [0.5, hexA(c, 0.8)],
        [1, hexA(c, 0)],
      ]);
    } else {
      ctx.fillStyle = c;
      circle(ctx, n.x, n.y, r * 0.36);
    }
  }

  const selHalf = Math.max(GRID / 2, reach + 8) + (tier ? (s.fx ? 8 : 4) : 0);
  if (selected) {
    const red = s.th.danger;
    ctx.save();
    if (s.fx && !s.light) {
      ctx.shadowColor = red;
      ctx.shadowBlur = 10;
    }
    ctx.strokeStyle = red;
    ctx.lineWidth = 3.2;
    ctx.lineCap = "square";
    corners(ctx, n.x, n.y, selHalf, Math.max(9, selHalf * 0.42));
    ctx.restore();
    // 圓形節點中央的紅點；紙張、終端機會遮住內容，問題解決的節點會蓋住符號，所以不畫
    if (shape === "circle" && !glyphOf(n.data)) {
      ctx.fillStyle = red;
      circle(ctx, n.x, n.y, Math.max(2.6, r * 0.22));
    }
  }

  if (s.mode === "link" && n.data.id === s.linkFirstId) {
    ctx.strokeStyle = s.th.link;
    ctx.lineWidth = 2;
    ring(ctx, n.x, n.y, reach + 5 + (s.fx ? (Math.sin(t * 0.01) + 1) * 2 : 1));
  }

  if (n.data.id === s.markId || s.peekIds?.has(n.data.id)) drawMark(ctx, n, reach, t, s);

  const ai = s.aiMark(n.data.id);
  if (ai) {
    const bx = n.x + (shape === "circle" ? r * 0.85 : box.hw);
    const by = n.y - (shape === "circle" ? r * 0.85 : box.hh);
    const amber = s.th.gold;
    ctx.fillStyle = ai === "busy" ? hexA(amber, 0.4 + 0.4 * Math.abs(Math.sin(t * 0.006))) : amber;
    circle(ctx, bx, by, 4);
    ctx.strokeStyle = s.light ? "#ffffff" : "rgba(0,0,0,0.6)";
    ctx.lineWidth = 1.2;
    ring(ctx, bx, by, 4);
  }

  if (n.flash) {
    const fa = t - n.flash;
    if (fa < 1400) {
      for (let q = 0; q < 2; q++) {
        const pp = Math.min(1, Math.max(0, (fa - q * 250) / 1000));
        if (pp <= 0 || pp >= 1) continue;
        ctx.strokeStyle = hexA(c, (1 - pp) * 0.9);
        ctx.lineWidth = 2.5;
        ring(ctx, n.x, n.y, reach + 6 + pp * 46);
      }
    } else n.flash = 0;
  }

  if (!lod.labels && !selected && !hovered) return;
  let label = n.data.title || tr("common.untitled");
  if (label.length > 12) label = label.slice(0, 12) + "…";
  let ly = n.y + box.hh + (s.fx ? (tier >= 2 ? 30 : tier ? 24 : 18) : tier ? 20 : 17);
  if (selected) ly = Math.max(ly, n.y + selHalf + 16);
  const shadow = !!th.shadow && (lod.shadow || selected || hovered);
  const font = s.light ? '"Segoe UI", "Microsoft JhengHei", sans-serif' : '"Noto Sans TC", "Microsoft JhengHei", sans-serif';
  const px1 = devicePx(12 + tier * 0.7);
  const f1 = `${tier >= 2 ? "600 " : ""}${px1}px ${font}`;
  const c1 = tier ? s.th.labelHi : s.th.label;
  const metaOn = s.meta && (lod.meta || selected || hovered);
  const metaText = metaOn ? `${nodeLabel(n.data)}${tier ? "  " + tierName(tier) : ""}` : "";
  const px2 = devicePx(10);
  const f2 = `${px2}px ${s.light ? '"Segoe UI", sans-serif' : '"Share Tech Mono", monospace'}`;
  const tc = TIERS[tier].color;
  const c2 = tc ? hexA(col(tc, s.light), 0.9) : s.th.sub;
  // 名稱與編號的間距（裝置像素，用名稱目前的字體大小算）
  const metaDy = Math.round(15 * labelScale);
  // 試過無效的解法：名稱畫刪除線
  const strike = isStruck(n.data);
  /** 以 (x, y) 為錨點（水平置中、名稱的基線）畫出名稱與編號；sf 設定字型 */
  const paint = (k: CanvasRenderingContext2D, x: number, y: number, sf: (f: string) => void) => {
    k.textAlign = "center";
    k.textBaseline = "alphabetic";
    if (shadow) {
      k.shadowColor = th.shadow!;
      k.shadowBlur = 6;
    }
    sf(f1);
    k.fillStyle = c1;
    k.fillText(label, x, y);
    if (strike) {
      const w = k.measureText(label).width;
      k.fillRect(x - w / 2, y - px1 * 0.33, w, Math.max(1, Math.round(px1 * 0.09)));
    }
    if (metaOn) {
      sf(f2);
      k.fillStyle = c2;
      k.fillText(metaText, x, y + metaDy);
    }
    if (shadow) k.shadowBlur = 0;
  };
  const m = lod.m;
  const X = m.a * n.x + m.e;
  const Y = m.d * ly + m.f;
  const sc = m.a / labelScale;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // 縮放進行中（名稱的字還是縮放前的大小）：從圖集貼上縮放後的小圖，字的大小才能連續跟上
  if (Math.abs(sc - 1) > 0.002 && !selected && !hovered) {
    const key = `${label}|${f1}|${c1}|${metaText}|${f2}|${c2}|${shadow ? 1 : 0}|${strike ? 1 : 0}`;
    const pad = shadow ? 8 : 2;
    let w = 0;
    let slot = atlasPeek(key);
    if (slot === undefined) {
      setFont(ctx, f1);
      w = ctx.measureText(label).width;
      if (metaOn) {
        setFont(ctx, f2);
        w = Math.max(w, ctx.measureText(metaText).width);
      }
      const up = px1 + pad;
      const down = (metaOn ? metaDy + px2 * 0.35 : px1 * 0.35) + pad;
      slot = atlasSlot(key, w + pad * 2, up + down, w / 2 + pad, up, (k, x, y) => paint(k, x, y, (f) => (k.font = f)));
    }
    const atlas = atlasCanvas();
    if (slot && atlas) {
      ctx.drawImage(atlas, slot.x, slot.y, slot.w, slot.h, X - slot.ax * sc, Y - slot.ay * sc, slot.w * sc, slot.h * sc);
      ctx.setTransform(m.a, 0, 0, m.d, m.e, m.f);
      return;
    }
  }
  paint(ctx, Math.round(X), Math.round(Y), (f) => setFont(ctx, f));
  ctx.setTransform(m.a, 0, 0, m.d, m.e, m.f);
}

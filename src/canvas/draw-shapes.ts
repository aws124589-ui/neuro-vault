/**
 * 特殊外形的節點本體（外形的大小見 graph/shape.ts）：
 * - 文件節點：直式 A4 紙，右上角折角，紙面有幾條代表文字的橫線。
 * - 程式碼節點：終端機小視窗，標題列有三個圓點與語言，視窗裡是 </> 與閃爍的游標。
 * - 對話節點：左下有尾巴的對話泡泡，裡面三個點。
 * 顏色用節點自己的顏色與主題的 palette；紙面、終端機底色是中性的黑白。
 */
import { parseCode } from "../core/code-body";
import { shapeBox, type NodeShape } from "../graph/shape";
import { hexA } from "./colors";
import type { CanvasPalette } from "../theme/themes";

export interface ShapeStyle {
  /** 節點顏色（已依主題調整） */
  c: string;
  light: boolean;
  fx: boolean;
  tier: number;
  th: CanvasPalette;
  /** 節點很多又縮小時：省掉看不清楚的小細節 */
  dense?: boolean;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** 畫出節點本體；body 是節點內文（程式碼節點用來取語言） */
export function drawShape(ctx: CanvasRenderingContext2D, shape: NodeShape, x: number, y: number, r: number, body: string, t: number, s: ShapeStyle): void {
  if (shape === "paper") drawPaper(ctx, x, y, r, s);
  else if (shape === "terminal") drawTerminal(ctx, x, y, r, body, t, s);
  else if (shape === "bubble") drawBubble(ctx, x, y, r, s);
}

function drawPaper(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, s: ShapeStyle) {
  const { hw, hh } = shapeBox("paper", r);
  const fold = hw * 0.55;
  const L = x - hw;
  const R = x + hw;
  const T = y - hh;
  const B = y + hh;
  const outline = () => {
    ctx.beginPath();
    ctx.moveTo(L, T);
    ctx.lineTo(R - fold, T);
    ctx.lineTo(R, T + fold);
    ctx.lineTo(R, B);
    ctx.lineTo(L, B);
    ctx.closePath();
  };
  // 紙面：淺色主題是白紙；深色主題是帶一點節點顏色的深色紙
  outline();
  ctx.fillStyle = s.light ? "#ffffff" : "rgba(14, 20, 28, 0.94)";
  ctx.fill();
  ctx.fillStyle = hexA(s.c, s.light ? 0.08 : 0.16 + s.tier * 0.03);
  ctx.fill();
  ctx.strokeStyle = hexA(s.c, 0.95);
  ctx.lineWidth = 1.5 + s.tier * 0.25;
  ctx.lineJoin = "round";
  ctx.stroke();
  // 折角
  ctx.beginPath();
  ctx.moveTo(R - fold, T);
  ctx.lineTo(R - fold, T + fold);
  ctx.lineTo(R, T + fold);
  ctx.closePath();
  ctx.fillStyle = hexA(s.c, s.light ? 0.35 : 0.55);
  ctx.fill();
  ctx.stroke();
  // 代表文字的橫線：第一條是標題（比較粗），其他長短不一
  const pad = hw * 0.32;
  const lines = [0.62, 1, 0.9, 1, 0.7];
  const top = T + hh * 0.42;
  const gap = (hh * 2 - (top - T) - hh * 0.3) / (lines.length - 1);
  ctx.lineCap = "round";
  lines.forEach((k, i) => {
    const ly = top + i * gap;
    const w = (i === 0 ? hw * 2 - pad * 2 - fold * 0.6 : hw * 2 - pad * 2) * k;
    ctx.strokeStyle = hexA(s.c, i === 0 ? 0.95 : 0.55);
    ctx.lineWidth = i === 0 ? Math.max(1.4, r * 0.16) : Math.max(0.8, r * 0.08);
    ctx.beginPath();
    ctx.moveTo(L + pad, ly);
    ctx.lineTo(L + pad + w, ly);
    ctx.stroke();
  });
  ctx.lineCap = "butt";
}

function drawTerminal(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, body: string, t: number, s: ShapeStyle) {
  const { hw, hh } = shapeBox("terminal", r);
  const L = x - hw;
  const T = y - hh;
  const W = hw * 2;
  const H = hh * 2;
  const rad = Math.max(2, r * 0.22);
  const bar = H * 0.27;
  // 視窗：不論主題都是深色的終端機
  roundRect(ctx, L, T, W, H, rad);
  ctx.fillStyle = s.light ? "#1b2430" : "rgba(5, 9, 14, 0.96)";
  ctx.fill();
  ctx.strokeStyle = hexA(s.c, 0.95);
  ctx.lineWidth = 1.5 + s.tier * 0.25;
  ctx.stroke();
  // 標題列
  ctx.save();
  roundRect(ctx, L, T, W, H, rad);
  ctx.clip();
  ctx.fillStyle = hexA(s.c, 0.28);
  ctx.fillRect(L, T, W, bar);
  ctx.restore();
  ctx.strokeStyle = hexA(s.c, 0.6);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(L, T + bar);
  ctx.lineTo(L + W, T + bar);
  ctx.stroke();
  // 三個圓點
  const dr = Math.max(1.1, bar * 0.18);
  [s.th.danger, s.th.gold, s.th.accent].forEach((dc, i) => {
    ctx.fillStyle = dc;
    ctx.beginPath();
    ctx.arc(L + bar * 0.55 + i * dr * 3, T + bar / 2, dr, 0, Math.PI * 2);
    ctx.fill();
  });
  // 語言（標題列右邊）
  const lang = parseCode(body).lang;
  if (lang) {
    ctx.font = `${Math.max(5, bar * 0.62)}px Consolas, "Cascadia Mono", monospace`;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "rgba(255, 255, 255, 0.75)";
    ctx.fillText(lang.slice(0, 6), L + W - bar * 0.4, T + bar / 2 + 0.5);
  }
  // 視窗內容：</> 加上閃爍的游標
  const fs = Math.max(7, r * 0.78);
  ctx.font = `bold ${fs}px Consolas, "Cascadia Mono", monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const cy = T + bar + (H - bar) / 2;
  ctx.fillStyle = s.c;
  ctx.fillText("</>", x - fs * 0.25, cy);
  const on = !s.fx || Math.floor(t / 530) % 2 === 0;
  if (on) {
    ctx.fillStyle = hexA(s.c, 0.9);
    ctx.fillRect(x + fs * 0.72, cy - fs * 0.38, fs * 0.42, fs * 0.76);
  }
}

function drawBubble(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, s: ShapeStyle) {
  const { hw, hh } = shapeBox("bubble", r);
  const L = x - hw;
  const T = y - hh;
  const W = hw * 2;
  const H = hh * 2;
  const rad = Math.min(hh * 0.9, r * 0.9);
  // 泡泡：圓角框＋左下方的尾巴，畫成同一條外框
  const tail = { x0: L + W * 0.2, x1: L + W * 0.38, tip: { x: L + W * 0.12, y: T + H + hh * 0.42 } };
  const outline = () => {
    ctx.beginPath();
    ctx.moveTo(L + rad, T);
    ctx.arcTo(L + W, T, L + W, T + H, rad);
    ctx.arcTo(L + W, T + H, L, T + H, rad);
    ctx.lineTo(tail.x1, T + H);
    ctx.lineTo(tail.tip.x, tail.tip.y);
    ctx.lineTo(tail.x0, T + H);
    ctx.arcTo(L, T + H, L, T, rad);
    ctx.arcTo(L, T, L + W, T, rad);
    ctx.closePath();
  };
  outline();
  ctx.fillStyle = s.light ? "#ffffff" : "rgba(14, 20, 28, 0.94)";
  ctx.fill();
  ctx.fillStyle = hexA(s.c, s.light ? 0.1 : 0.18 + s.tier * 0.03);
  ctx.fill();
  ctx.strokeStyle = hexA(s.c, 0.95);
  ctx.lineWidth = 1.5 + s.tier * 0.25;
  ctx.lineJoin = "round";
  ctx.stroke();
  // 泡泡裡的三個點（代表一來一往的對話）；dense 時太小看不到
  if (s.dense) return;
  const dr = Math.max(1.4, r * 0.2);
  for (let i = -1; i <= 1; i++) {
    ctx.fillStyle = hexA(s.c, 0.9);
    ctx.beginPath();
    ctx.arc(x + i * dr * 3.4, y, dr, 0, Math.PI * 2);
    ctx.fill();
  }
}

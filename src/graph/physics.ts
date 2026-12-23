/**
 * 力導向排列：
 * - 庫侖斥力：只計算鄰近格子裡的節點（空間格子），節點多時成本約與節點數成正比
 * - 碰撞間距：節點之間至少留出標籤的空間（標籤是橫的，水平方向需要更寬）
 * - 連結像彈簧（自然長度 150）
 * - 圈層：連結最多的節點被拉往中心，越少的越外圈，沒有連結的在最外圍（見 computeRings）
 * 固定的節點回到自己的格子；上色區塊裡的節點被拉往區塊中心。
 */
import { shapeReach } from "./shape";
import type { GNode, Graph } from "./model";
import { ZONE } from "../core/constants";
import { TIERS } from "./tiers";
import { zoneKey } from "./zones";

/** 斥力的作用距離，也是空間格子的大小 */
const CELL = 260;
const REPULSE = 700;
/** 節點之間至少留給標籤的空間 */
const LABEL_GAP = 44;
/** 間距的倍數：標籤是橫的，水平方向要更寬；標籤在圓圈下方，垂直方向也要多留一些 */
const STRETCH_X = 1.6;
const STRETCH_Y = 1.25;
const COLLIDE = 0.5;
/** 每個節點大約佔的寬度，決定整張圖圈層的大小 */
const SPACING = 120;
const RADIAL_K = 0.0035;
/** 沒有連結的節點往外圈的拉力倍數：一開始在中間時要能穿過連結的節點，到最外圈 */
const LONE_RADIAL = 3;
const SPRING_LEN = 150;
const SPRING_K = 0.012;
const SPRING_K_DRAG = 0.028;
const ZONE_PULL = 0.0004;
/** 節點離不同色區塊邊界至少保持的距離 */
const ZONE_MARGIN = 26;
const DAMPING = 0.85;
/** 微幅漂浮的力 */
const DRIFT = 0.006;
const MAX_SPEED = 6;
/** 開始降溫後，從溫度 1 降到 ALPHA_MIN 的時間（毫秒）；依實際經過的時間，和螢幕更新率無關。
 * 加上先維持全力的 HOLD_MS（model.ts），剛打開分頁時約 20 秒停下 */
const COOL_MS = 12000;
/** 低於這個溫度就停止排列的計算（只剩漂浮、出場、等級大小的動畫） */
export const ALPHA_MIN = 0.005;
/** 拖曳中至少保持的溫度 */
const ALPHA_DRAG = 0.3;

/** 斥力與碰撞：用空間格子只找鄰近的節點。 */
function pairForces(ns: GNode[], alpha: number) {
  // 格子的 key 用數字（字串 key 每格畫面要產生上萬個字串，節點多時很慢）
  const grid = new Map<number, number[]>();
  const key = (cx: number, cy: number) => (cx + 32768) * 65536 + (cy + 32768);
  const cxs = new Int32Array(ns.length);
  const cys = new Int32Array(ns.length);
  ns.forEach((n, i) => {
    const cx = (cxs[i] = Math.floor(n.x / CELL));
    const cy = (cys[i] = Math.floor(n.y / CELL));
    const k = key(cx, cy);
    const list = grid.get(k);
    if (list) list.push(i);
    else grid.set(k, [i]);
  });
  const cut2 = CELL * CELL;
  for (let i = 0; i < ns.length; i++) {
    const a = ns[i];
    const cx = cxs[i];
    const cy = cys[i];
    for (let gx = cx - 1; gx <= cx + 1; gx++) {
      for (let gy = cy - 1; gy <= cy + 1; gy++) {
        const list = grid.get(key(gx, gy));
        if (!list) continue;
        for (const j of list) {
          if (j <= i) continue;
          const b = ns[j];
          let dx = a.x - b.x;
          let dy = a.y - b.y;
          let d2 = dx * dx + dy * dy;
          if (d2 > cut2) continue;
          if (d2 < 0.01) {
            dx = Math.random() - 0.5;
            dy = Math.random() - 0.5;
            d2 = dx * dx + dy * dy;
          }
          const d = Math.sqrt(d2);
          const fa = free(a);
          const fb = free(b);
          // 庫侖斥力：連結多的節點推得比較用力，讓周圍留出空間；到作用距離時平滑降為 0
          const mass = (1 + a.deg * 0.12) * (1 + b.deg * 0.12);
          const fade = 1 - d2 / cut2;
          const f = ((REPULSE * mass) / (d2 + 100)) * fade * fade * alpha;
          const fx = (dx / d) * f;
          const fy = (dy / d) * f;
          if (fa) {
            a.vx += fx;
            a.vy += fy;
          }
          if (fb) {
            b.vx -= fx;
            b.vy -= fy;
          }
          // 碰撞：以拉長的橢圓距離判斷，重疊時直接把位置推開
          const ex = dx / STRETCH_X;
          const ey = dy / STRETCH_Y;
          const ed = Math.sqrt(ex * ex + ey * ey);
          // 紙張、終端機比圓形大，用外形的外接半徑
          const min = shapeReach(a.data.type, a.rr) + shapeReach(b.data.type, b.rr) + LABEL_GAP;
          if (ed < min && (fa || fb)) {
            const push = ((min - ed) / (ed || 1)) * COLLIDE * alpha;
            const share = fa && fb ? 0.5 : 1;
            // 互相靠近的速度也消掉，不然下一格又被其他力推回來（會抖動）
            const nx = dx / d;
            const ny = dy / d;
            const vn = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
            if (fa) {
              a.x += dx * push * share;
              a.y += dy * push * share;
              if (vn < 0) {
                a.vx -= nx * vn * share;
                a.vy -= ny * vn * share;
              }
            }
            if (fb) {
              b.x -= dx * push * share;
              b.y -= dy * push * share;
              if (vn < 0) {
                b.vx += nx * vn * share;
                b.vy += ny * vn * share;
              }
            }
          }
        }
      }
    }
  }
}

/**
 * 前進一格（約 1/60 秒）。t 是 performance.now()，用來做漂浮與出場動畫。
 * 回傳 true 表示還在動（排列還沒停、或還有動畫），畫面要繼續更新。
 */
export function step(g: Graph, t: number): boolean {
  const ns = g.nodes;
  const dragging = ns.find((n) => n.drag);
  if (dragging) g.heat(ALPHA_DRAG);
  const dt = g.lastStep ? Math.min(t - g.lastStep, 100) : 16.7;
  g.lastStep = t;
  if (g.alpha < ALPHA_MIN) return animate(ns, t, dt);
  const alpha = g.alpha;
  if (g.hold > 0) g.hold -= Math.max(0, dt);
  else g.alpha *= Math.pow(ALPHA_MIN, Math.max(0, dt) / COOL_MS);
  pairForces(ns, alpha);
  // 圈層的大小：依節點數決定整張圖的半徑
  const outer = SPACING * Math.sqrt(ns.length / Math.PI) + SPACING;

  for (const l of g.links) {
    const a = g.get(l.data.from_id);
    const b = g.get(l.data.to_id);
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.hypot(dx, dy) || 0.001;
    const k = (dragging && (dragging === a || dragging === b) ? SPRING_K_DRAG : SPRING_K) * alpha;
    const fx = (dx / d) * (d - SPRING_LEN) * k;
    const fy = (dy / d) * (d - SPRING_LEN) * k;
    if (free(a)) {
      a.vx += fx;
      a.vy += fy;
    }
    if (free(b)) {
      b.vx -= fx;
      b.vy -= fy;
    }
  }

  for (const n of ns) {
    n.rr += (TIERS[n.tier].r - n.rr) * 0.06;
    if (n.drag) {
      n.x += (n.drag.x - n.x) * 0.35;
      n.y += (n.drag.y - n.y) * 0.35;
      n.vx = n.vy = 0;
    } else if (n.data.pinned) {
      n.x += (n.data.x - n.x) * 0.22;
      n.y += (n.data.y - n.y) * 0.22;
      n.vx = n.vy = 0;
    } else {
      const bx = Math.floor(n.x / ZONE);
      const by = Math.floor(n.y / ZONE);
      const zc = g.zones.get(zoneKey(bx, by));
      if (zc) {
        // 在上色的區塊裡：被拉往區塊中心，而不是分頁重心
        n.vx += (bx * ZONE + ZONE / 2 - n.x) * ZONE_PULL * alpha;
        n.vy += (by * ZONE + ZONE / 2 - n.y) * ZONE_PULL * alpha;
      } else {
        // 拉往自己圈層的圓周：連結最多的在中心，最少的在外圍
        const rx = n.x - g.anchor.x;
        const ry = n.y - g.anchor.y;
        const r = Math.hypot(rx, ry);
        const target = outer * Math.sqrt(n.ring);
        if (r > 1) {
          const f = (target - r) * RADIAL_K * (n.deg ? 1 : LONE_RADIAL) * alpha;
          n.vx += (rx / r) * f;
          n.vy += (ry / r) * f;
        }
      }
      n.vx += Math.cos(t * 0.00025 + n.phase) * DRIFT;
      n.vy += Math.sin(t * 0.00021 + n.phase * 1.7) * DRIFT;
      n.vx *= DAMPING;
      n.vy *= DAMPING;
      const sp = Math.hypot(n.vx, n.vy);
      if (sp > MAX_SPEED) {
        n.vx = (n.vx / sp) * MAX_SPEED;
        n.vy = (n.vy / sp) * MAX_SPEED;
      }
      let nx = n.x + n.vx;
      let ny = n.y + n.vy;
      if (zc) {
        // 不讓節點跑進顏色不同的相鄰區塊
        const x0 = bx * ZONE;
        const y0 = by * ZONE;
        const differs = (dx: number, dy: number) => g.zones.get(zoneKey(bx + dx, by + dy)) !== zc;
        if (nx < x0 + ZONE_MARGIN && differs(-1, 0)) {
          nx = Math.max(nx, x0 + ZONE_MARGIN);
          if (n.vx < 0) n.vx *= -0.3;
        }
        if (nx > x0 + ZONE - ZONE_MARGIN && differs(1, 0)) {
          nx = Math.min(nx, x0 + ZONE - ZONE_MARGIN);
          if (n.vx > 0) n.vx *= -0.3;
        }
        if (ny < y0 + ZONE_MARGIN && differs(0, -1)) {
          ny = Math.max(ny, y0 + ZONE_MARGIN);
          if (n.vy < 0) n.vy *= -0.3;
        }
        if (ny > y0 + ZONE - ZONE_MARGIN && differs(0, 1)) {
          ny = Math.min(ny, y0 + ZONE - ZONE_MARGIN);
          if (n.vy > 0) n.vy *= -0.3;
        }
      }
      n.x = nx;
      n.y = ny;
    }
    if (n.scale < 1 && t >= n.spawnAt) n.scale = Math.min(1, n.scale + 0.06);
  }
  return true;
}

/** 排列停止後：只推進漂浮、出場與等級大小的動畫（不算任何力，節點多時也很便宜）。回傳是否還有動畫。 */
function animate(ns: GNode[], t: number, dt: number): boolean {
  let busy = false;
  // 漂浮：和排列進行中的速度相同（漂浮的力 ÷ (1 − 阻尼)），位置來回擺動、不會越漂越遠
  const k = (DRIFT / (1 - DAMPING)) * (dt / 16.7);
  for (const n of ns) {
    if (free(n)) {
      n.x += Math.cos(t * 0.00025 + n.phase) * k;
      n.y += Math.sin(t * 0.00021 + n.phase * 1.7) * k;
    }
    const target = TIERS[n.tier].r;
    if (Math.abs(target - n.rr) > 0.05) {
      n.rr += (target - n.rr) * 0.06;
      busy = true;
    } else n.rr = target;
    if (n.scale < 1) {
      if (t >= n.spawnAt) n.scale = Math.min(1, n.scale + 0.06);
      busy = true;
    }
  }
  return busy;
}

function free(n: { drag: unknown; data: { pinned: boolean } }): boolean {
  return !n.drag && !n.data.pinned;
}

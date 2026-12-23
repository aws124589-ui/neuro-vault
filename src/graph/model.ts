/**
 * 目前分頁的圖在記憶體中的樣子：知識庫的資料（data）加上畫面用的執行期狀態。
 * 執行期狀態（速度、動畫、等級）不儲存。
 */
import { shapeReach } from "./shape";
import type { Node, Relation } from "../data/types";
import { TIERS, computeRings, computeTiers } from "./tiers";

export interface GNode {
  data: Node;
  /** 畫面上目前的位置（力導向排列會持續移動它；data.x / data.y 是最後一次存檔的位置） */
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** 拖曳中的目標位置 */
  drag: { x: number; y: number } | null;
  deg: number;
  tier: number;
  /** 圈層：0 = 中心（連結最多）、1 = 最外圈（見 computeRings） */
  ring: number;
  /** 目前半徑（往等級半徑漸變） */
  rr: number;
  /** 出現／消失動畫 0–1 */
  scale: number;
  spawnAt: number;
  phase: number;
  /** 被跳轉時的閃光起點 */
  flash: number;
}

export interface GLink {
  data: Relation;
  phase: number;
  speed: number;
}

/** 升溫到 1 之後維持全力排列的時間（毫秒），之後才開始降溫（physics.ts 的 COOL_MS） */
export const HOLD_MS = 8000;

export class Graph {
  nodes: GNode[] = [];
  links: GLink[] = [];
  anchor = { x: 0, y: 0 };
  /** 區塊顏色，key 為 "bx,by"（物理排列會用到） */
  zones = new Map<string, string>();
  /**
   * 排列的「溫度」：力的大小乘上它，每一格慢慢降到 0，低於 ALPHA_MIN 就停止計算（physics.ts）。
   * 節點多時各種力互相拉扯，不降溫的話永遠停不下來，畫面一直重算、CPU 一直被佔用。
   */
  alpha = 1;
  /** 上一次排列計算的時間（降溫依實際經過的時間） */
  lastStep = 0;
  /** 還要維持多久（毫秒）才開始降溫 */
  hold = HOLD_MS;
  private byId = new Map<string, GNode>();

  load(nodes: Node[], relations: Relation[], anchor: { x: number; y: number }, now = performance.now()): void {
    this.anchor = { ...anchor };
    const delay = spreadDelays(nodes);
    this.nodes = nodes.map((n, i) => makeNode(n, now + delay[i]));
    this.byId = new Map(this.nodes.map((n) => [n.data.id, n]));
    this.links = relations.filter((r) => this.byId.has(r.from_id) && this.byId.has(r.to_id)).map(makeLink);
    this.recompute();
  }

  /** 換成快照的內容（復原／重做）。還在的節點保留畫面上的狀態，只更新資料。 */
  restore(nodes: Node[], relations: Relation[], now = performance.now()): void {
    this.nodes = nodes.map((n) => {
      const old = this.byId.get(n.id);
      if (!old) return makeNode(n, now);
      old.data = n;
      return old;
    });
    this.byId = new Map(this.nodes.map((n) => [n.data.id, n]));
    this.links = relations.filter((r) => this.byId.has(r.from_id) && this.byId.has(r.to_id)).map(makeLink);
    this.recompute();
  }

  get(id: string | null | undefined): GNode | undefined {
    return id ? this.byId.get(id) : undefined;
  }

  addNode(n: Node, now = performance.now()): GNode {
    const g = makeNode(n, now);
    this.nodes.push(g);
    this.byId.set(n.id, g);
    this.recompute();
    return g;
  }

  /** 用存檔後的資料更新節點；位置只有固定的節點才跟著資料走。 */
  updateNode(n: Node): void {
    const g = this.byId.get(n.id);
    if (!g) return;
    g.data = n;
    this.heat(0.3);
    if (n.pinned) {
      g.vx = g.vy = 0;
    }
  }

  removeNode(id: string): void {
    this.nodes = this.nodes.filter((n) => n.data.id !== id);
    this.byId.delete(id);
    this.links = this.links.filter((l) => l.data.from_id !== id && l.data.to_id !== id);
    this.recompute();
  }

  addLink(r: Relation): void {
    this.links.push(makeLink(r));
    this.recompute();
  }

  removeLink(id: string): void {
    this.links = this.links.filter((l) => l.data.id !== id);
    this.recompute();
  }

  /** 兩個節點之間的關係（不分方向）。 */
  linkBetween(a: string, b: string): GLink | undefined {
    return this.links.find(
      (l) => (l.data.from_id === a && l.data.to_id === b) || (l.data.from_id === b && l.data.to_id === a),
    );
  }

  /** 有變動時讓排列重新動起來（只會升溫，不會降溫）。 */
  heat(a = 1): void {
    this.alpha = Math.max(this.alpha, a);
    // 先維持全力一段時間（依升溫的程度）再開始降溫，連結多的節點才來得及排到中心
    this.hold = Math.max(this.hold, a * HOLD_MS);
  }

  /** 重新計算連結數與等級。 */
  recompute(): void {
    this.heat();
    const t = computeTiers(
      this.nodes.map((n) => n.data),
      this.links.map((l) => l.data),
    );
    const rings = computeRings(new Map([...t].map(([id, v]) => [id, v.deg])));
    for (const n of this.nodes) {
      const v = t.get(n.data.id)!;
      n.deg = v.deg;
      n.tier = v.tier;
      n.ring = rings.get(n.data.id) ?? 1;
    }
  }

  /** 最上層（最後畫）的、在 (wx, wy) 之下的節點。 */
  hitTest(wx: number, wy: number): GNode | undefined {
    for (let i = this.nodes.length - 1; i >= 0; i--) {
      const n = this.nodes[i];
      const r = shapeReach(n.data.type, n.rr * n.scale) + 8;
      if ((wx - n.x) ** 2 + (wy - n.y) ** 2 <= r * r) return n;
    }
    return undefined;
  }

  /** 位置和上次存檔差超過 0.5 的未固定節點，回傳後視為已存檔。 */
  takeMovedPositions(): [string, number, number][] {
    const out: [string, number, number][] = [];
    for (const n of this.nodes) {
      if (n.data.pinned || n.drag) continue;
      if (Math.abs(n.x - n.data.x) > 0.5 || Math.abs(n.y - n.data.y) > 0.5) {
        const x = Math.round(n.x * 10) / 10;
        const y = Math.round(n.y * 10) / 10;
        n.data = { ...n.data, x, y };
        out.push([n.data.id, x, y]);
      }
    }
    return out;
  }
}

/** 進入分頁時節點從中心往外擴散出現：最外圈的節點晚這麼多毫秒 */
export const SPREAD_MS = 900;

/** 每個節點出現的延遲：依和所有節點中心的距離，越外面越晚（位置不動，只是出現的先後） */
export function spreadDelays(nodes: { x: number; y: number }[]): number[] {
  if (!nodes.length) return [];
  const cx = nodes.reduce((a, n) => a + n.x, 0) / nodes.length;
  const cy = nodes.reduce((a, n) => a + n.y, 0) / nodes.length;
  const d = nodes.map((n) => Math.hypot(n.x - cx, n.y - cy));
  const max = Math.max(...d);
  return d.map((v) => (max > 0 ? Math.round((v / max) * SPREAD_MS) : 0));
}

function makeNode(n: Node, spawnAt: number): GNode {
  return {
    data: n,
    x: n.x,
    y: n.y,
    vx: 0,
    vy: 0,
    drag: null,
    deg: 0,
    tier: 0,
    ring: 1,
    rr: TIERS[0].r,
    scale: 0,
    spawnAt,
    phase: Math.random() * Math.PI * 2,
    flash: 0,
  };
}

function makeLink(r: Relation): GLink {
  return { data: r, phase: Math.random(), speed: 0.0003 + Math.random() * 0.00035 };
}

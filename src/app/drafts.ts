/**
 * AI 草稿層：邊答邊建圖時長出來的節點與連結。只存在記憶體，使用者確認後才寫入知識庫。
 * 草稿不參與物理模擬，出現時放在依據節點附近的空位。
 */
import type { DraftLink, DraftNode, Ref } from "../ai/graph-stream";
import type { Point } from "../canvas/camera";

export interface DraftItem extends DraftNode {
  x: number;
  y: number;
  /** 出現的時間（performance.now()），用來播放長出來的動畫 */
  born: number;
}

export interface DraftEdge extends DraftLink {
  born: number;
}

/** 要補進既有節點內文的內容（同一個節點的多段會合併） */
export interface DraftBody {
  id: string;
  text: string;
  born: number;
}

/** 在 anchor 周圍找一個和所有 taken 點都保持距離的位置（由內往外一圈一圈找）。 */
export function placeNear(anchor: Point, taken: Point[], seed: number, gap = 100): Point {
  const start = (seed % 16) * (Math.PI / 8);
  for (let r = 150; r <= 750; r += 60) {
    const steps = Math.max(10, Math.round((2 * Math.PI * r) / gap));
    for (let i = 0; i < steps; i++) {
      const a = start + (i * 2 * Math.PI) / steps;
      const p = { x: anchor.x + Math.cos(a) * r, y: anchor.y + Math.sin(a) * r };
      if (taken.every((q) => Math.hypot(q.x - p.x, q.y - p.y) >= gap)) return p;
    }
  }
  return { x: anchor.x + 800, y: anchor.y };
}

const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

export class DraftLayer {
  nodes: DraftItem[] = [];
  edges: DraftEdge[] = [];
  bodies: DraftBody[] = [];
  /** 在圖上點選的草稿 */
  picked: string | null = null;

  /** pos：既有節點的位置；others：所有既有節點的位置（避免重疊） */
  constructor(
    private pos: (id: string) => Point | null,
    private others: () => Point[],
  ) {}

  get empty(): boolean {
    return !this.nodes.length && !this.edges.length && !this.bodies.length;
  }

  clear(): void {
    this.nodes = [];
    this.edges = [];
    this.bodies = [];
    this.picked = null;
  }

  addBody(id: string, text: string, now: number): void {
    const cur = this.bodies.find((b) => b.id === id);
    if (cur) cur.text += `\n${text}`;
    else this.bodies.push({ id, text, born: now });
  }

  point(r: Ref): Point | null {
    if (r.kind === "node") return this.pos(r.id);
    return this.nodes.find((n) => n.key === r.key) ?? null;
  }

  /** 新增草稿節點：放在依據節點（沒有時放在上一個草稿或 fallback）附近。 */
  addNode(n: DraftNode, now: number, fallback: Point): DraftItem {
    const anchors = n.basis.map((id) => this.pos(id)).filter((p): p is Point => !!p);
    const last = this.nodes[this.nodes.length - 1];
    const anchor = anchors.length
      ? { x: anchors.reduce((a, p) => a + p.x, 0) / anchors.length, y: anchors.reduce((a, p) => a + p.y, 0) / anchors.length }
      : (last ?? fallback);
    const p = placeNear(anchor, [...this.others(), ...this.nodes], hash(n.key));
    const item = { ...n, x: p.x, y: p.y, born: now };
    this.nodes.push(item);
    return item;
  }

  addLink(l: DraftLink, now: number): void {
    this.edges.push({ ...l, born: now });
  }

  /** 移除草稿節點（連到它們的草稿連結一起移除）。 */
  remove(keys: string[]): void {
    const gone = new Set(keys);
    this.nodes = this.nodes.filter((n) => !gone.has(n.key));
    this.edges = this.edges.filter((e) => !(e.a.kind === "draft" && gone.has(e.a.key)) && !(e.b.kind === "draft" && gone.has(e.b.key)));
    if (this.picked && gone.has(this.picked)) this.picked = null;
  }

  /** 世界座標下的草稿節點 */
  hit(p: Point, r = 26): string | null {
    for (let i = this.nodes.length - 1; i >= 0; i--) {
      const n = this.nodes[i];
      if (Math.hypot(n.x - p.x, n.y - p.y) <= r) return n.key;
    }
    return null;
  }
}

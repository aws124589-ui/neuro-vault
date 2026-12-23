/**
 * 問題解決的排版（純函式，座標都是「格子數」，(0, 0) 是根節點所在的格子）：
 * - 魚骨圖：問題是魚頭，原因（和子問題）當魚骨沿著魚頭的水平線上下交錯往左排，每根骨頭底下的更細原因往外排在骨頭左邊；解法排在魚頭右邊
 * - 樹狀圖：問題在最上面，原因、子問題、解法一層一層往下排
 * 節點之間左右隔 4 格、上下隔 3 格，名稱才不會疊在一起。
 */

/** 有方向、決定上下層的關係：起點是子節點、終點是上一層 */
export const CHILD_RELS: ReadonlySet<string> = new Set(["sub_of", "cause_of", "solves"]);

export type ProblemLayout = "fishbone" | "tree";

export interface PRel {
  from: string;
  to: string;
  type: string;
}

type Cell = [number, number];

/** 左右、上下的間距（格） */
export const DX = 4;
export const DY = 3;

/** 子節點的排序：原因、子問題、解法 */
const ORDER: Record<string, number> = { cause_of: 0, sub_of: 1, solves: 2 };

/** 從 root 往下走的樹：每個節點的子節點（每個節點只出現一次，有環也不會無限走下去） */
export function problemTree(root: string, rels: PRel[]): Map<string, { id: string; rel: string }[]> {
  const kids = new Map<string, { id: string; rel: string }[]>();
  const into = new Map<string, PRel[]>();
  for (const r of rels) {
    if (!CHILD_RELS.has(r.type)) continue;
    const arr = into.get(r.to);
    if (arr) arr.push(r);
    else into.set(r.to, [r]);
  }
  const seen = new Set([root]);
  const queue = [root];
  while (queue.length) {
    const id = queue.shift()!;
    const list: { id: string; rel: string }[] = [];
    for (const r of [...(into.get(id) ?? [])].sort((a, b) => ORDER[a.type] - ORDER[b.type])) {
      if (seen.has(r.from)) continue;
      seen.add(r.from);
      queue.push(r.from);
      list.push({ id: r.from, rel: r.type });
    }
    kids.set(id, list);
  }
  return kids;
}

/** 樹狀圖：每個節點在自己子樹寬度的正中間，下一層往下 DY 格 */
export function treeLayout(root: string, rels: PRel[]): Map<string, Cell> {
  const kids = problemTree(root, rels);
  const width = new Map<string, number>();
  const w = (id: string): number => {
    const ks = kids.get(id) ?? [];
    const v = ks.length ? ks.reduce((s, k) => s + w(k.id), 0) : 1;
    width.set(id, v);
    return v;
  };
  w(root);
  const out = new Map<string, Cell>();
  const place = (id: string, left: number, depth: number) => {
    // (寬度 - 1) / 2 可能是 .5，乘上偶數的 DX 一定是整數格
    out.set(id, [(left + (width.get(id)! - 1) / 2) * DX, depth * DY]);
    let l = left;
    for (const k of kids.get(id) ?? []) {
      place(k.id, l, depth + 1);
      l += width.get(k.id)!;
    }
  };
  place(root, 0, 0);
  const [rx] = out.get(root)!;
  for (const [id, [x, y]] of out) out.set(id, [x - rx, y]);
  return out;
}

/**
 * 魚骨圖：每根骨頭佔一欄（寬 2×DX），上下交錯。骨頭的節點貼著魚頭的水平線（上下 DY 格），
 * 底下的更細原因在骨頭左邊、從 2×DY 格開始往外疊：遠處骨頭連到魚頭的線都貼著水平線走，不會穿過近處的原因。
 */
export function fishboneLayout(root: string, rels: PRel[]): Map<string, Cell> {
  const kids = problemTree(root, rels);
  const below = (id: string): string[] => (kids.get(id) ?? []).flatMap((k) => [k.id, ...below(k.id)]);
  const out = new Map<string, Cell>([[root, [0, 0]]]);
  const top = kids.get(root) ?? [];
  const bones = top.filter((k) => k.rel !== "solves");
  bones.forEach((b, k) => {
    const side = k % 2 === 0 ? -1 : 1;
    const xb = -(DX + 2) - Math.floor(k / 2) * DX * 2;
    out.set(b.id, [xb, side * DY]);
    below(b.id).forEach((id, j) => out.set(id, [xb - DX, side * DY * (j + 2)]));
  });
  // 魚頭右邊：解法（和它們底下的節點）由上往下排，以魚頭為中心
  const sols = top.filter((k) => k.rel === "solves").flatMap((k) => [k.id, ...below(k.id)]);
  const y0 = -Math.floor((sols.length - 1) / 2) * DY;
  sols.forEach((id, i) => out.set(id, [DX + 2, y0 + i * DY]));
  return out;
}

export function problemLayout(kind: ProblemLayout, root: string, rels: PRel[]): Map<string, Cell> {
  return kind === "fishbone" ? fishboneLayout(root, rels) : treeLayout(root, rels);
}

/**
 * 已經排好（父節點固定）的版面加入新的子節點：在父節點附近找一個空位，舊的節點都不動。
 * dir 是偏好的方向（通常是從上一層指向父節點），沒有時往下；occupied 是其他固定節點所在的格子。
 * 空位：和每個固定的節點左右至少差 DX 格、或上下至少差 DY 格。
 */
export function growSpot(parent: Cell, occupied: Cell[], dir: Cell | null): Cell {
  const free = (x: number, y: number) => occupied.every(([ox, oy]) => Math.abs(ox - x) >= DX || Math.abs(oy - y) >= DY);
  const [ux, uy] = dir && (dir[0] || dir[1]) ? unit(dir) : [0, 1];
  let best: Cell | null = null;
  let bestScore = Infinity;
  for (let i = -3; i <= 3; i++)
    for (let j = -3; j <= 3; j++) {
      if (!i && !j) continue;
      const dx = i * DX;
      const dy = j * DY;
      const x = parent[0] + dx;
      const y = parent[1] + dy;
      if (!free(x, y)) continue;
      // 近的優先；往偏好方向的加分，反方向的扣分
      const d = Math.hypot(i, j);
      const score = d - 0.9 * ((i * ux + j * uy) / d);
      if (score < bestScore) {
        bestScore = score;
        best = [x, y];
      }
    }
  return best ?? [parent[0], parent[1] + DY];
}

function unit([x, y]: Cell): [number, number] {
  const d = Math.hypot(x, y);
  return [x / d, y / d];
}

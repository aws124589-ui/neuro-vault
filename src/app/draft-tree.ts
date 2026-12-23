/**
 * 草稿清單的資料夾式索引（純函式）：把草稿和它們連到的既有節點（整個相連的範圍）排成一棵樹。
 * 上下層：問題解決的有方向關係（子節點 → 上一層）優先；其他連結從優先的根往外走，先碰到的當上一層。
 */
import { CHILD_RELS } from "../graph/problem-layout";

export interface TreeNode {
  id: string;
  type: string;
  /** 草稿（還沒加入）或這次對話剛寫入的節點 */
  isNew: boolean;
}

/** a、b 是節點 id；rel 是問題解決的關係時 a 是子節點、b 是上一層 */
export interface TreeEdge {
  a: string;
  b: string;
  rel?: string;
}

export interface TreeRow {
  id: string;
  depth: number;
  /** 是不是同一層的最後一個（畫 └ 還是 ├） */
  last: boolean;
  /** 每一層祖先底下還有沒有其他兄弟（畫不畫 │） */
  guides: boolean[];
}

const REL_ORDER: Record<string, number> = { cause_of: 0, sub_of: 1, solves: 2 };

export function buildTree(nodes: TreeNode[], edges: TreeEdge[]): TreeRow[] {
  const ids = new Set(nodes.map((n) => n.id));
  const order = new Map(nodes.map((n, i) => [n.id, i]));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const parent = new Map<string, string>();
  const relOf = new Map<string, string>();
  const adj = new Map<string, string[]>();
  const link = (x: string, y: string) => {
    const a = adj.get(x);
    if (a) a.push(y);
    else adj.set(x, [y]);
  };
  /** y 是不是 x 的祖先（避免有方向的關係繞成環） */
  const above = (x: string, y: string) => {
    for (let p: string | undefined = y; p; p = parent.get(p)) if (p === x) return true;
    return false;
  };
  for (const e of edges) {
    if (!ids.has(e.a) || !ids.has(e.b) || e.a === e.b) continue;
    link(e.a, e.b);
    link(e.b, e.a);
    if (e.rel && CHILD_RELS.has(e.rel) && !parent.has(e.a) && !above(e.a, e.b)) {
      parent.set(e.a, e.b);
      relOf.set(e.a, e.rel);
    }
  }
  // 根的優先順序：問題 → 既有節點 → 草稿，同樣的照原本順序
  const rank = (id: string) => {
    const n = byId.get(id)!;
    return (n.type === "question" ? 0 : 2) + (n.isNew ? 1 : 0);
  };
  const sorted = [...nodes.map((n) => n.id)].sort((a, b) => rank(a) - rank(b) || order.get(a)! - order.get(b)!);
  // 沒有有方向上一層的節點：從優先的根往外走，先碰到的當上一層
  const seen = new Set<string>();
  for (const r of sorted) {
    if (seen.has(r) || parent.has(r)) continue;
    seen.add(r);
    const queue = [r];
    while (queue.length) {
      const x = queue.shift()!;
      for (const y of adj.get(x) ?? []) {
        if (seen.has(y)) continue;
        const p = parent.get(y);
        if (p && p !== x) continue;
        if (!p) parent.set(y, x);
        seen.add(y);
        queue.push(y);
      }
    }
  }
  const kids = new Map<string, string[]>();
  for (const [c, p] of parent) {
    const k = kids.get(p);
    if (k) k.push(c);
    else kids.set(p, [c]);
  }
  const sortKids = (list: string[]) =>
    list.sort((a, b) => (REL_ORDER[relOf.get(a) ?? ""] ?? 3) - (REL_ORDER[relOf.get(b) ?? ""] ?? 3) || order.get(a)! - order.get(b)!);
  const rows: TreeRow[] = [];
  const done = new Set<string>();
  const walk = (id: string, depth: number, last: boolean, guides: boolean[]) => {
    if (done.has(id)) return;
    done.add(id);
    rows.push({ id, depth, last, guides });
    const ks = sortKids(kids.get(id) ?? []);
    ks.forEach((k, i) => walk(k, depth + 1, i === ks.length - 1, depth ? [...guides, !last] : []));
  };
  const roots = sorted.filter((id) => !parent.has(id));
  roots.forEach((r, i) => walk(r, 0, i === roots.length - 1, []));
  // 保險：任何沒走到的（不應該發生）當成根
  for (const id of sorted) if (!done.has(id)) walk(id, 0, true, []);
  return rows;
}

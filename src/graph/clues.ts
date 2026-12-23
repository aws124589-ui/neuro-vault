/**
 * 線索推理的圖演算法（不用 AI，算得很快）：
 * - importance：每個節點的重要度 = 連結數＋下游（兩步內能走到幾個節點）＋橋（介數中心性：很多最短路徑經過它）
 * - candidates：找「還沒連起來、但可能有關」的節點對，交給 AI 逐對判斷（src/auto/flows.ts 的 clue 流程）
 *   訊號：共同的鄰居、相隔幾步、分屬不同的群（連通的子圖）、標題與內文用字相近
 * - shortestPath：兩個節點之間的最短路徑（給 AI 看，也用來在圖上亮出線索鏈）
 */

export interface ClueNode {
  id: string;
  title: string;
  body: string;
}

type Adj = Map<string, Set<string>>;

export function adjacency(ids: string[], links: [string, string][]): Adj {
  const adj: Adj = new Map(ids.map((id) => [id, new Set<string>()]));
  for (const [a, b] of links) {
    if (a === b || !adj.has(a) || !adj.has(b)) continue;
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
  }
  return adj;
}

/** 從 s 出發的最短距離（只走到 maxHops 步；Infinity 表示不限） */
function bfs(adj: Adj, s: string, maxHops = Infinity): Map<string, number> {
  const dist = new Map([[s, 0]]);
  let frontier = [s];
  for (let d = 1; frontier.length && d <= maxHops; d++) {
    const next: string[] = [];
    for (const u of frontier)
      for (const v of adj.get(u) ?? [])
        if (!dist.has(v)) {
          dist.set(v, d);
          next.push(v);
        }
    frontier = next;
  }
  return dist;
}

/** 介數中心性（Brandes），節點數小於幾百時很快 */
function betweenness(adj: Adj): Map<string, number> {
  const cb = new Map<string, number>([...adj.keys()].map((k) => [k, 0]));
  for (const s of adj.keys()) {
    const stack: string[] = [];
    const pred = new Map<string, string[]>();
    const sigma = new Map<string, number>([[s, 1]]);
    const dist = new Map<string, number>([[s, 0]]);
    const q = [s];
    for (let i = 0; i < q.length; i++) {
      const v = q[i];
      stack.push(v);
      for (const w of adj.get(v)!) {
        if (!dist.has(w)) {
          dist.set(w, dist.get(v)! + 1);
          q.push(w);
        }
        if (dist.get(w) === dist.get(v)! + 1) {
          sigma.set(w, (sigma.get(w) ?? 0) + sigma.get(v)!);
          (pred.get(w) ?? pred.set(w, []).get(w)!).push(v);
        }
      }
    }
    const delta = new Map<string, number>();
    while (stack.length) {
      const w = stack.pop()!;
      for (const v of pred.get(w) ?? []) delta.set(v, (delta.get(v) ?? 0) + (sigma.get(v)! / sigma.get(w)!) * (1 + (delta.get(w) ?? 0)));
      if (w !== s) cb.set(w, cb.get(w)! + (delta.get(w) ?? 0));
    }
  }
  return cb;
}

const norm = (m: Map<string, number>) => {
  const max = Math.max(0, ...m.values());
  return (id: string) => (max ? (m.get(id) ?? 0) / max : 0);
};

/** 重要度（0～3）：連結數、兩步內的下游、橋，各自正規化到 0～1 再相加 */
export function importance(ids: string[], links: [string, string][]): Map<string, number> {
  const adj = adjacency(ids, links);
  const deg = norm(new Map(ids.map((id) => [id, adj.get(id)!.size])));
  const reach = norm(new Map(ids.map((id) => [id, bfs(adj, id, 2).size - 1])));
  const bridge = norm(betweenness(adj));
  return new Map(ids.map((id) => [id, deg(id) + reach(id) + bridge(id)]));
}

/** 用字：中文切兩字一組，英數取整個詞（小寫） */
function terms(s: string): Set<string> {
  const out = new Set<string>();
  for (const w of s.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []) out.add(w);
  for (const run of s.match(/[㐀-鿿]+/g) ?? []) for (let i = 0; i + 1 < run.length; i++) out.add(run.slice(i, i + 2));
  return out;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n / (a.size + b.size - n);
}

export interface Candidate {
  a: string;
  b: string;
  score: number;
  /** 共同的鄰居 */
  common: string[];
  /** 相隔幾步；Infinity 表示不相連（分屬不同的群） */
  hops: number;
  /** 用字相近的程度（0～1） */
  similar: number;
}

/**
 * 候選的節點對：至少一端是 from 裡的節點、彼此還沒連起來、相隔 2～maxHops 步或分屬不同的群。
 * 分數 = 共同鄰居（Adamic–Adar）＋用字相近＋兩端的重要度；不同群的稍微加分（只是不同群、又沒有其他關聯的通常很牽強，所以加得不多）。
 * skip(a, b) 為 true 的不列入（例如已經有「發現」節點連著兩端）。
 */
export function candidates(
  nodes: ClueNode[],
  links: [string, string][],
  opt: { from: string[]; maxHops: number; limit: number; weight: Map<string, number>; skip?: (a: string, b: string) => boolean },
): Candidate[] {
  const ids = nodes.map((n) => n.id);
  const adj = adjacency(ids, links);
  const words = new Map(nodes.map((n) => [n.id, terms(`${n.title} ${n.title} ${n.body.slice(0, 400)}`)]));
  const comp = new Map<string, number>();
  let c = 0;
  for (const id of ids) {
    if (comp.has(id)) continue;
    for (const k of bfs(adj, id).keys()) comp.set(k, c);
    c++;
  }
  const seen = new Set<string>();
  const out: Candidate[] = [];
  const from = new Set(opt.from);
  for (const a of opt.from) {
    if (!adj.has(a)) continue;
    const dist = bfs(adj, a, opt.maxHops);
    for (const b of ids) {
      if (b === a || adj.get(a)!.has(b)) continue;
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      if (seen.has(key) || opt.skip?.(a, b)) continue;
      seen.add(key);
      const hops = dist.get(b) ?? (comp.get(a) === comp.get(b) ? opt.maxHops + 1 : Infinity);
      const common = [...adj.get(a)!].filter((x) => adj.get(b)!.has(x));
      const aa = common.reduce((s, x) => s + 1 / Math.log(2 + adj.get(x)!.size), 0);
      const similar = jaccard(words.get(a)!, words.get(b)!);
      // 同一群但距離超過上限、又沒有相近用字的，太遠也太牽強
      if (hops > opt.maxHops && hops !== Infinity && similar < 0.08) continue;
      const cross = hops === Infinity ? 0.3 : 0;
      const score = aa + similar * 3 + cross + 0.3 * ((opt.weight.get(a) ?? 0) + (opt.weight.get(b) ?? 0)) + (from.has(b) ? 0.2 : 0);
      out.push({ a, b, score, common, hops, similar });
    }
  }
  return out.sort((x, y) => y.score - x.score).slice(0, opt.limit);
}

/** 兩個節點之間的最短路徑（包含兩端）；不相連時回傳 null */
export function shortestPath(ids: string[], links: [string, string][], a: string, b: string): string[] | null {
  const adj = adjacency(ids, links);
  const prev = new Map<string, string>();
  const q = [a];
  const seen = new Set([a]);
  for (let i = 0; i < q.length; i++) {
    const u = q[i];
    if (u === b) break;
    for (const v of adj.get(u) ?? [])
      if (!seen.has(v)) {
        seen.add(v);
        prev.set(v, u);
        q.push(v);
      }
  }
  if (!seen.has(b)) return null;
  const path = [b];
  while (path[0] !== a) path.unshift(prev.get(path[0])!);
  return path;
}

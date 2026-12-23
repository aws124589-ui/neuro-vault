/**
 * AI 排版的排列：每一群佔一塊相鄰的區塊（5×5 格），群內的節點固定在格子中心，彼此至少隔一格
 * （標題才不會疊在一起），而且排法本身留有空白（每 3 個空一排、圈與圈之間空一圈），不會擠成一整塊四邊形。
 * 群與群之間至少空一個區塊。
 *
 * 群怎麼擺（arrange）：
 *   grid    方格分區：由左到右，一列 3 群就換列（很大的群超過一列的寬度時也換列）
 *             1 2 3
 *             4 5 6
 *   center  中心展開：最大、連結最多的群放中間，其他群依和中心群的連結多寡圍在四周（先上下左右，再四個角）
 *   spiral  螺旋：依群的大小從中心往外繞
 *   columns 直欄：每群一欄，像看板
 * 群內怎麼擺（inner）：
 *   grid    整齊格子：一列一列排，每 3 個空一排（見 gridCells）
 *   hub     重要的在中間：依傳入的順序（呼叫端先依連結數排好），從中心往外排成一圈圈圓環（見 ringCells）
 *   spiral  從群的中心依順序往外繞（圈與圈之間空一排，見 gappedSpiral）
 *   tree    樹狀展開：由上往下長成樹（見 treeCells）
 * 群的大小（幾個區塊）由群內排出來的範圍決定。
 */
import { GRID, ZONE } from "../core/constants";

/** 方格分區：一列排幾群 */
export const GROUPS_PER_ROW = 3;
/** 方格分區：一列最多幾個區塊寬（群很大時的上限） */
export const ROW_BLOCKS = 12;

export const ARRANGES = ["grid", "center", "spiral", "columns"] as const;
export type Arrange = (typeof ARRANGES)[number];
export const INNERS = ["grid", "hub", "spiral", "tree"] as const;
export type Inner = (typeof INNERS)[number];

export interface LayoutOpts {
  arrange: Arrange;
  inner: Inner;
  /** 節點之間的連結（中心展開用來挑中心群、決定其他群靠多近） */
  links: [string, string][];
  /** 二層分群：第 i 群的子群（每個子群各自排成一小塊，見 packSubs）；沒有時整群一起排 */
  subs: (string[][] | null | undefined)[];
}

export interface ClusterLayout {
  /** 節點 id → 固定的位置 */
  pos: Map<string, { x: number; y: number }>;
  /** 要上色的區塊：第幾群 */
  blocks: { bx: number; by: number; group: number }[];
  /** 用到的區塊範圍（含群之間的空隙），用來清掉範圍內原本的區塊顏色 */
  area: { bx0: number; by0: number; bx1: number; by1: number };
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 方形螺旋上的點：(0,0)、(1,0)、(1,1)、(0,1)、(-1,1)、(-1,0)… */
function* spiralPoints(): Generator<[number, number]> {
  let x = 0;
  let y = 0;
  yield [x, y];
  const dirs = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ];
  for (let len = 1, d = 0; len < 2000; len++)
    for (let k = 0; k < 2; k++, d = (d + 1) % 4)
      for (let i = 0; i < len; i++) {
        x += dirs[d][0];
        y += dirs[d][1];
        yield [x, y];
      }
}

/** 已經放好的群（每個四周留一個區塊的空隙） */
function occupancy() {
  const used = new Set<string>();
  return {
    free(r: Rect) {
      for (let x = r.x - 1; x <= r.x + r.w; x++) for (let y = r.y - 1; y <= r.y + r.h; y++) if (used.has(`${x},${y}`)) return false;
      return true;
    },
    take(r: Rect) {
      for (let x = r.x; x < r.x + r.w; x++) for (let y = r.y; y < r.y + r.h; y++) used.add(`${x},${y}`);
    },
  };
}

/** 方格分區：一列 3 群就換列 */
function placeGrid(sizes: { w: number; h: number }[]): Rect[] {
  const out: Rect[] = [];
  let cx = 0;
  let cy = 0;
  let rowH = 0;
  let inRow = 0;
  for (const s of sizes) {
    if (cx > 0 && (inRow >= GROUPS_PER_ROW || cx + s.w > ROW_BLOCKS)) {
      cx = 0;
      cy += rowH + 1;
      rowH = 0;
      inRow = 0;
    }
    inRow++;
    out.push({ x: cx, y: cy, ...s });
    cx += s.w + 1;
    rowH = Math.max(rowH, s.h);
  }
  return out;
}

/** 直欄：每群一欄，由左到右 */
function placeColumns(sizes: { w: number; h: number }[]): Rect[] {
  let cx = 0;
  return sizes.map((s) => {
    const r = { x: cx, y: 0, ...s };
    cx += s.w + 1;
    return r;
  });
}

/** 群放在 (ax, ay) 附近時的位置（以群的中心對齊） */
const around = (ax: number, ay: number, s: { w: number; h: number }): Rect => ({ x: ax - Math.floor((s.w - 1) / 2), y: ay - Math.floor((s.h - 1) / 2), ...s });

/** 螺旋：大的群先放在中心，其他依大小沿著螺旋找第一個放得下的位置（每兩個區塊一步，剛好空一個區塊） */
function placeSpiral(sizes: { w: number; h: number }[]): Rect[] {
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[b].w * sizes[b].h - sizes[a].w * sizes[a].h || a - b);
  const occ = occupancy();
  const out: Rect[] = [];
  for (const i of order) {
    for (const [px, py] of spiralPoints()) {
      const r = around(px * 2, py * 2, sizes[i]);
      if (!occ.free(r)) continue;
      occ.take(r);
      out[i] = r;
      break;
    }
  }
  return out;
}

/** 中心展開的方向：先上下左右，再四個角 */
const DIRS: [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [-1, -1],
  [1, -1],
  [-1, 1],
];

/** 中心展開：中心群放中間；其他群依和中心群的連結多寡（再依大小）分配方向，沿著那個方向找第一個放得下的位置 */
function placeCenter(sizes: { w: number; h: number }[], groups: string[][], links: [string, string][]): Rect[] {
  const gOf = new Map<string, number>();
  groups.forEach((ids, g) => ids.forEach((id) => gOf.set(id, g)));
  const deg = sizes.map(() => 0);
  const between = new Map<string, number>();
  for (const [a, b] of links) {
    const ga = gOf.get(a);
    const gb = gOf.get(b);
    if (ga === undefined || gb === undefined) continue;
    deg[ga]++;
    deg[gb]++;
    if (ga !== gb) {
      const k = `${Math.min(ga, gb)},${Math.max(ga, gb)}`;
      between.set(k, (between.get(k) ?? 0) + 1);
    }
  }
  const idx = sizes.map((_, i) => i);
  const hub = idx.reduce((best, i) => (deg[i] + groups[i].length > deg[best] + groups[best].length ? i : best), 0);
  const tie = (i: number) => between.get(`${Math.min(i, hub)},${Math.max(i, hub)}`) ?? 0;
  const rest = idx.filter((i) => i !== hub).sort((a, b) => tie(b) - tie(a) || groups[b].length - groups[a].length || a - b);
  const occ = occupancy();
  const out: Rect[] = [];
  out[hub] = around(0, 0, sizes[hub]);
  occ.take(out[hub]);
  rest.forEach((i, k) => {
    const [dx, dy] = DIRS[k % DIRS.length];
    for (let j = 1; j < 500; j++) {
      const r = around(dx * j, dy * j, sizes[i]);
      if (!occ.free(r)) continue;
      occ.take(r);
      out[i] = r;
      break;
    }
  });
  return out;
}

/**
 * 整齊格子：節點隔一格排，每 3 個再多空一排，看得出一格一格（3×3 一小塊）：
 *   ○ ○ ○   ○ ○ ○
 *   ○ ○ ○   ○ ○ ○
 *
 *   ○ ○ ○   ○
 * 一列排幾個取 3 的倍數、大致成正方形；直欄固定一列 3 個。
 */
function gridCells(n: number, arrange: Arrange): [number, number][] {
  const cols = arrange === "columns" ? 3 : Math.max(3, Math.ceil(Math.sqrt(n) / 3) * 3);
  const at = (i: number) => i * 2 + Math.floor(i / 3) * 2;
  return Array.from({ length: n }, (_, i) => [at(i % cols), at(Math.floor(i / cols))]);
}

/** 圓環：第 k 圈的半徑（格） */
const RING_GAP = 4;
/** 圓環上相鄰節點的距離（格）；對齊格子後至少還隔一格 */
const RING_STEP = 3;

/**
 * 重要的在中間：第一個放中心，其他依順序一圈圈往外排成圓環；圈與圈之間空一圈，
 * 每圈的節點平均分布（最後一圈不滿時也平均分開），看得出是從中心展開。
 */
export function ringCells(n: number): [number, number][] {
  const out: [number, number][] = n ? [[0, 0]] : [];
  for (let k = 1; out.length < n; k++) {
    const r = k * RING_GAP;
    const m = Math.min(Math.floor((2 * Math.PI * r) / RING_STEP), n - out.length);
    for (let j = 0; j < m; j++) {
      const a = -Math.PI / 2 + (2 * Math.PI * j) / m;
      out.push([Math.round(r * Math.cos(a)), Math.round(r * Math.sin(a))]);
    }
  }
  return out;
}

/** 平移到左上角是 (0, 0) */
function normalize(cells: [number, number][]): [number, number][] {
  const mx = Math.min(...cells.map((c) => c[0]));
  const my = Math.min(...cells.map((c) => c[1]));
  return cells.map(([x, y]) => [x - mx, y - my]);
}

/**
 * 有間隔的螺旋：每轉一個彎多走一步（1、2、3、4…），相鄰的兩圈之間剛好空一排，看得出是一條螺旋線
 *   ○ ○ ○ ○ ○ ○
 *   ○ . . . . ○
 *   ○ . ● ○ . ○
 *   ○ . . ○ . ○
 *   ○ ○ ○ ○ . ○
 */
export function* gappedSpiral(): Generator<[number, number]> {
  let x = 0;
  let y = 0;
  yield [x, y];
  const dirs = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ];
  for (let len = 1; len < 4000; len++) {
    const [dx, dy] = dirs[(len - 1) % 4];
    for (let i = 0; i < len; i++) {
      x += dx;
      y += dy;
      yield [x, y];
    }
  }
}

/**
 * 樹狀展開（由上往下）：從連結最多的節點出發，沿著連結長出一棵樹（每個節點只掛在第一次走到它的上一層），
 * 葉子由左到右隔一格排，上一層放在自己的子節點中間；每一層隔 3 格。
 * 不相連的另一團長成另一棵樹放在右邊；完全沒有連結的節點排在樹的下方。
 * ids 照重要度排好（同一層的兄弟依這個順序）；回傳每個節點的格子（相對位置）。
 */
export function treeCells(ids: string[], links: [string, string][]): Map<string, [number, number]> {
  const order = new Map(ids.map((id, i) => [id, i]));
  const adj = new Map(ids.map((id) => [id, [] as string[]]));
  for (const [a, b] of links) {
    if (!adj.has(a) || !adj.has(b) || a === b) continue;
    adj.get(a)!.push(b);
    adj.get(b)!.push(a);
  }
  const deg = (id: string) => adj.get(id)!.length;
  const rank = (a: string, b: string) => deg(b) - deg(a) || order.get(a)! - order.get(b)!;
  const kids = new Map<string, string[]>();
  const seen = new Set<string>();
  const roots: string[] = [];
  for (const root of [...ids].sort(rank)) {
    if (seen.has(root) || !deg(root)) continue;
    roots.push(root);
    seen.add(root);
    const q = [root];
    while (q.length) {
      const cur = q.shift()!;
      const next = adj.get(cur)!.filter((n) => !seen.has(n)).sort(rank);
      const uniq = [...new Set(next)];
      for (const n of uniq) seen.add(n);
      kids.set(cur, uniq);
      q.push(...uniq);
    }
  }
  const out = new Map<string, [number, number]>();
  let nextX = 0;
  let maxY = -3;
  // 用堆疊代替遞迴（很深的鏈也不會爆）
  for (const root of roots) {
    const stack: { id: string; depth: number; done: boolean }[] = [{ id: root, depth: 0, done: false }];
    while (stack.length) {
      const top = stack[stack.length - 1];
      const ch = kids.get(top.id) ?? [];
      if (!top.done && ch.length) {
        top.done = true;
        for (let i = ch.length - 1; i >= 0; i--) stack.push({ id: ch[i], depth: top.depth + 1, done: false });
        continue;
      }
      stack.pop();
      const y = top.depth * 3;
      maxY = Math.max(maxY, y);
      if (!ch.length) {
        out.set(top.id, [nextX, y]);
        nextX += 2;
      } else {
        const a = out.get(ch[0])![0];
        const b = out.get(ch[ch.length - 1])![0];
        out.set(top.id, [Math.floor((a + b) / 4) * 2, y]);
      }
    }
    nextX += 2; // 樹與樹之間多空一格
  }
  // 沒有連結的節點：排在樹的下方
  const lone = ids.filter((id) => !out.has(id));
  const W = Math.max(Math.ceil(Math.sqrt(lone.length)), Math.floor((nextX - 2) / 2));
  const y0 = maxY + 4;
  lone.forEach((id, i) => out.set(id, [(i % W) * 2, y0 + Math.floor(i / W) * 2]));
  return out;
}

/** 一群節點在群裡的格子（相對位置，隔一格） */
function cellsOf(ids: string[], arrange: Arrange, inner: Inner, links: [string, string][]): [number, number][] {
  if (inner === "tree") {
    const m = treeCells(ids, links);
    return normalize(ids.map((id) => m.get(id)!));
  }
  // 有間隔的螺旋：依順序走前 n 個點
  if (inner === "spiral") {
    const pts: [number, number][] = [];
    for (const [x, y] of gappedSpiral()) {
      if (pts.length >= ids.length) break;
      pts.push([x * 2, y * 2]);
    }
    return normalize(pts);
  }
  if (inner === "hub") return normalize(ringCells(ids.length));
  return gridCells(ids.length, arrange);
}

/**
 * 子群之間空幾格：要明顯大於子群內部的空白才看得出是不同的小塊。
 * 整齊格子的節點隔一格，空 3 格就夠；圓環、螺旋、樹狀本身就比較疏，要空更多。
 */
export const SUB_GAP = 3;
export const subGap = (inner: Inner) => (inner === "hub" ? 8 : inner === "grid" ? SUB_GAP : 6);

/**
 * 二層分群：把每個子群排好的格子（各自從 0 開始）拼成一群。
 * 由左到右擺（之間空 gap 格），超過大約正方形的寬度就換列；直欄排列時由上往下疊成一欄。回傳平移後的格子（順序不變）。
 */
export function packSubs(subs: [number, number][][], arrange: Arrange, gap = SUB_GAP): [number, number][][] {
  const box = subs.map((cs) => ({ w: Math.max(0, ...cs.map((c) => c[0])) + 1, h: Math.max(0, ...cs.map((c) => c[1])) + 1 }));
  const area = box.reduce((a, b) => a + (b.w + gap) * (b.h + gap), 0);
  const width = arrange === "columns" ? 0 : Math.max(...box.map((b) => b.w), Math.ceil(Math.sqrt(area)));
  let x = 0;
  let y = 0;
  let rowH = 0;
  return subs.map((cs, i) => {
    const b = box[i];
    if (x > 0 && x + b.w > width) {
      x = 0;
      y += rowH + gap;
      rowH = 0;
    }
    const out = cs.map(([cx, cy]) => [cx + x, cy + y] as [number, number]);
    x += b.w + gap;
    rowH = Math.max(rowH, b.h);
    return out;
  });
}

/**
 * origin：排列的左上角（世界座標，會對齊到區塊）；groups：每群的節點 id；colored：哪幾群要替區塊上色。
 * 中心展開與螺旋會把整個排列平移，讓左上角落在 origin。
 */
export function clusterLayout(groups: string[][], origin: { x: number; y: number }, colored: (i: number) => boolean = () => true, opts: Partial<LayoutOpts> = {}): ClusterLayout {
  const arrange = opts.arrange ?? "grid";
  const inner = opts.inner ?? "grid";
  const bx0 = Math.floor(origin.x / ZONE);
  const by0 = Math.floor(origin.y / ZONE);
  const links = opts.links ?? [];
  // 有子群的群：節點依子群的順序排，格子是各子群拼起來的
  const live = groups
    .map((ids, i) => {
      const subs = opts.subs?.[i]?.filter((s) => s.length);
      return subs && subs.length > 1 ? { ids: subs.flat(), i, subs } : { ids, i, subs: null };
    })
    .filter((g) => g.ids.length);
  const cells = live.map((g) => (g.subs ? packSubs(g.subs.map((s) => cellsOf(s, arrange, inner, links)), arrange, subGap(inner)).flat() : cellsOf(g.ids, arrange, inner, links)));
  // 群的大小（區塊）由群內的範圍算出
  const sizes = cells.map((cs) => ({ w: Math.floor(Math.max(...cs.map((c) => c[0])) / 5) + 1, h: Math.floor(Math.max(...cs.map((c) => c[1])) / 5) + 1 }));
  const rects =
    arrange === "center"
      ? placeCenter(sizes, live.map((g) => g.ids), links)
      : arrange === "spiral"
        ? placeSpiral(sizes)
        : arrange === "columns"
          ? placeColumns(sizes)
          : placeGrid(sizes);
  // 平移到 origin
  const mx = Math.min(...rects.map((r) => r.x));
  const my = Math.min(...rects.map((r) => r.y));
  const pos = new Map<string, { x: number; y: number }>();
  const blocks: ClusterLayout["blocks"] = [];
  let bx1 = bx0;
  let by1 = by0;
  live.forEach(({ ids, i }, k) => {
    const r = { ...rects[k], x: rects[k].x - mx + bx0, y: rects[k].y - my + by0 };
    ids.forEach((id, j) => {
      const [cx, cy] = cells[k][j];
      pos.set(id, { x: r.x * ZONE + cx * GRID + GRID / 2, y: r.y * ZONE + cy * GRID + GRID / 2 });
    });
    // 上色：群佔的整塊區塊（由上而下、由左而右；圓環中間空的區塊也上色，背景才是完整的一塊）
    if (colored(i)) for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) blocks.push({ bx: r.x + x, by: r.y + y, group: i });
    bx1 = Math.max(bx1, r.x + r.w - 1);
    by1 = Math.max(by1, r.y + r.h - 1);
  });
  return { pos, blocks, area: { bx0, by0, bx1, by1 } };
}

/** 分層排列：一欄最多幾個節點（超過就在同一層裡再開一欄） */
export const LAYER_ROWS = 10;

/**
 * 分層排列：每一層一欄（太長就折成幾欄），欄與欄隔 4 格（標題才放得下），欄內上下隔一格、垂直置中。
 * 不上區塊色；用在不分群時的「分層」。
 */
export function layerLayout(layers: string[][], origin: { x: number; y: number }): ClusterLayout {
  const bx0 = Math.floor(origin.x / ZONE);
  const by0 = Math.floor(origin.y / ZONE);
  const cols = layers.flatMap((ids) => Array.from({ length: Math.ceil(ids.length / LAYER_ROWS) }, (_, k) => ids.slice(k * LAYER_ROWS, (k + 1) * LAYER_ROWS)));
  const tall = Math.max(1, ...cols.map((c) => c.length));
  const pos = new Map<string, { x: number; y: number }>();
  cols.forEach((ids, c) =>
    ids.forEach((id, i) => pos.set(id, { x: bx0 * ZONE + c * 4 * GRID + GRID / 2, y: by0 * ZONE + (tall - ids.length + i * 2) * GRID + GRID / 2 })),
  );
  const cells = (n: number) => Math.ceil(n / 5);
  return { pos, blocks: [], area: { bx0, by0, bx1: bx0 + cells(cols.length * 4) - 1, by1: by0 + cells(tall * 2) - 1 } };
}

/**
 * 不分群時的「分層」：從連結最多的節點出發，相隔一步的放第二層、兩步的放第三層……
 * 不相連的另一團從它自己連結最多的節點出發，層數照樣算；完全沒有連結的節點放在最後一層。
 * 每一層裡依連結數由多到少。
 */
export function layers(ids: string[], links: [string, string][]): string[][] {
  const adj = new Map(ids.map((id) => [id, [] as string[]]));
  for (const [a, b] of links) {
    if (!adj.has(a) || !adj.has(b) || a === b) continue;
    adj.get(a)!.push(b);
    adj.get(b)!.push(a);
  }
  const deg = (id: string) => adj.get(id)!.length;
  const byDeg = [...ids].sort((a, b) => deg(b) - deg(a));
  const depth = new Map<string, number>();
  for (const root of byDeg) {
    if (depth.has(root) || !deg(root)) continue;
    depth.set(root, 0);
    const q = [root];
    while (q.length) {
      const cur = q.shift()!;
      for (const nb of adj.get(cur)!)
        if (!depth.has(nb)) {
          depth.set(nb, depth.get(cur)! + 1);
          q.push(nb);
        }
    }
  }
  const out: string[][] = [];
  for (const id of byDeg) if (depth.has(id)) (out[depth.get(id)!] ??= []).push(id);
  const lone = byDeg.filter((id) => !depth.has(id));
  if (lone.length) out.push(lone);
  return out.filter(Boolean);
}

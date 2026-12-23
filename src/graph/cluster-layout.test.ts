import { describe, expect, it } from "vitest";
import { GRID, ZONE } from "../core/constants";
import { LAYER_ROWS, SUB_GAP, clusterLayout, gappedSpiral, layerLayout, layers, packSubs, ringCells, treeCells } from "./cluster-layout";
import { sanitizeLayout, DEFAULT_LAYOUT } from "./layout-prefs";
import { buildClusterPrompt, groupRange, parseClusters } from "../ai/cluster";

const ids = (p: string, n: number) => Array.from({ length: n }, (_, i) => `${p}${i}`);

describe("AI 排版的方格分區", () => {
  it("群內隔一格放在格子中心，每 3 個再多空一排；群之間空一個區塊", () => {
    const L = clusterLayout([ids("a", 10), ids("b", 2)], { x: 0, y: 0 });
    expect(L.pos.get("a0")).toEqual({ x: GRID / 2, y: GRID / 2 });
    expect(L.pos.get("a1")).toEqual({ x: 2 * GRID + GRID / 2, y: GRID / 2 });
    // a 群 10 個 → 一列 6 個（第 0、2、4 格，空一排，第 8、10、12 格）
    expect(L.pos.get("a3")).toEqual({ x: 8 * GRID + GRID / 2, y: GRID / 2 });
    expect(L.pos.get("a5")).toEqual({ x: 12 * GRID + GRID / 2, y: GRID / 2 });
    expect(L.pos.get("a6")).toEqual({ x: GRID / 2, y: 2 * GRID + GRID / 2 });
    expect(L.pos.get("a9")).toEqual({ x: 8 * GRID + GRID / 2, y: 2 * GRID + GRID / 2 });
    // a 群佔 3 個區塊寬；b 群在右邊空一個區塊之後
    expect(L.pos.get("b0")).toEqual({ x: 4 * ZONE + GRID / 2, y: GRID / 2 });
    expect(L.blocks).toEqual([
      { bx: 0, by: 0, group: 0 },
      { bx: 1, by: 0, group: 0 },
      { bx: 2, by: 0, group: 0 },
      { bx: 4, by: 0, group: 1 },
    ]);
    expect(new Set([...L.pos.values()].map((p) => `${p.x},${p.y}`)).size).toBe(12);
  });

  it("對齊到區塊；一列 3 群就換列（123／456）；不上色的群不佔區塊顏色", () => {
    const groups = Array.from({ length: 7 }, (_, g) => ids(`g${g}`, 9));
    const L = clusterLayout(groups, { x: 500, y: -10 }, (i) => i !== 6);
    // 起點對齊到區塊（500 → 第 2 個區塊；-10 → 第 -1 個）
    expect(L.pos.get("g00")).toEqual({ x: 2 * ZONE + GRID / 2, y: -ZONE + GRID / 2 });
    // 每群 1 個區塊＋1 個空隙：第 1 列 g0 g1 g2，第 2 列 g3 g4 g5（中間空一列），第 3 列 g6
    const at = (g: number) => L.pos.get(`g${g}0`)!;
    expect([0, 1, 2].map((g) => at(g).y)).toEqual([-ZONE + GRID / 2, -ZONE + GRID / 2, -ZONE + GRID / 2]);
    expect(at(2).x).toBe(6 * ZONE + GRID / 2);
    expect(at(3)).toEqual({ x: 2 * ZONE + GRID / 2, y: ZONE + GRID / 2 });
    expect(at(5).x).toBe(at(2).x);
    expect(at(6)).toEqual({ x: 2 * ZONE + GRID / 2, y: 3 * ZONE + GRID / 2 });
    expect(L.blocks.length).toBe(6);
    expect(L.area).toEqual({ bx0: 2, by0: -1, bx1: 6, by1: 3 });
  });

  it("很大的群超過一列寬度時也換列", () => {
    // 每群 100 個 → 6 個區塊寬；第二群放不下一列 12 個區塊寬，提早換列
    const L = clusterLayout([ids("a", 100), ids("b", 100), ids("c", 100)], { x: 0, y: 0 });
    expect(L.pos.get("b0")!.x).toBe(GRID / 2);
    expect(L.pos.get("b0")!.y).toBeGreaterThan(L.pos.get("a99")!.y);
    expect(L.pos.get("c0")!.y).toBeGreaterThan(L.pos.get("b99")!.y);
  });
});

/** 區塊座標 → 這群的節點落在哪些區塊 */
const blocksOf = (L: ReturnType<typeof clusterLayout>, ids: string[]) => new Set(ids.map((id) => { const p = L.pos.get(id)!; return `${Math.floor(p.x / ZONE)},${Math.floor(p.y / ZONE)}`; }));
/** 位置不重疊，而且不同群的區塊至少隔一個區塊 */
function separated(L: ReturnType<typeof clusterLayout>, groups: string[][]) {
  const ps = [...L.pos.values()];
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) expect(Math.max(Math.abs(ps[i].x - ps[j].x), Math.abs(ps[i].y - ps[j].y))).toBeGreaterThanOrEqual(2 * GRID);
  const bs = groups.map((g) => [...blocksOf(L, g)].map((s) => s.split(",").map(Number)));
  for (let i = 0; i < bs.length; i++)
    for (let j = i + 1; j < bs.length; j++)
      for (const [ax, ay] of bs[i]) for (const [bx, by] of bs[j]) expect(Math.max(Math.abs(ax - bx), Math.abs(ay - by))).toBeGreaterThan(1);
}

describe("排列方式", () => {
  const groups = [ids("a", 20), ids("b", 9), ids("c", 5), ids("d", 3), ids("e", 9)];

  it("中心展開：連結最多的群在中間，和它連結最多的群先放在右邊緊鄰", () => {
    const links: [string, string][] = [["b0", "b1"], ["b1", "b2"], ["b2", "b3"], ["b0", "b4"], ["b0", "b5"], ["b0", "b6"], ["b0", "b7"], ["b0", "b8"], ["b0", "b3"], ["b3", "b6"], ["b0", "a1"], ["b0", "a2"], ["b1", "d0"], ["b1", "d1"], ["b1", "d2"]];
    const L = clusterLayout(groups, { x: 0, y: 0 }, () => true, { arrange: "center", inner: "grid", links });
    separated(L, groups);
    // 中心群 b（連結最多）；和 b 連結最多的 d 放右邊、a 放左邊
    const cx = (g: string[]) => Math.min(...g.map((id) => L.pos.get(id)!.x));
    expect(cx(groups[3])).toBeGreaterThan(cx(groups[1]));
    expect(cx(groups[0])).toBeLessThan(cx(groups[1]));
    // 整個排列的左上角對齊 origin
    expect(Math.min(...[...L.pos.values()].map((p) => p.x))).toBe(GRID / 2);
    expect(Math.min(...[...L.pos.values()].map((p) => p.y))).toBe(GRID / 2);
  });

  it("螺旋與直欄：不重疊、群與群隔開；直欄每群一欄", () => {
    for (const arrange of ["spiral", "columns", "grid"] as const) separated(clusterLayout(groups, { x: 0, y: 0 }, () => true, { arrange }), groups);
    // 群內樹狀、螺旋時群的大小由範圍決定，一樣不重疊
    const chainLinks = groups.flatMap((g) => g.slice(1).map((id, i) => [g[i], id] as [string, string]));
    for (const inner of ["tree", "spiral"] as const) separated(clusterLayout(groups, { x: 0, y: 0 }, () => true, { arrange: "center", inner, links: chainLinks }), groups);
    const L = clusterLayout(groups, { x: 0, y: 0 }, () => true, { arrange: "columns" });
    expect(blocksOf(L, groups[0])).toEqual(new Set(["0,0", "0,1", "0,2", "0,3"]));
    expect(L.pos.get("b0")!.x).toBe(2 * ZONE + GRID / 2);
  });

  it("群內「重要的在中間」：第一個在中心，其他排成圓環，圈與圈之間空一圈", () => {
    const L = clusterLayout([ids("a", 9)], { x: 0, y: 0 }, () => true, { inner: "hub" });
    // 9 個：中心 1 個＋第一圈 8 個（半徑 4 格）
    const c = L.pos.get("a0")!;
    expect(c).toEqual({ x: 4 * GRID + GRID / 2, y: 4 * GRID + GRID / 2 });
    for (const id of ids("a", 9).slice(1)) {
      const p = L.pos.get(id)!;
      expect(Math.hypot(p.x - c.x, p.y - c.y) / GRID).toBeCloseTo(4, 0);
    }
    // 30 個：第二圈（半徑 8 格）和第一圈之間沒有節點
    const ring = ringCells(30).map(([x, y]) => Math.hypot(x, y));
    expect(ring.filter((r) => r > 0 && r < 3.4).length).toBe(0);
    expect(ring.filter((r) => r > 4.6 && r < 7.4).length).toBe(0);
  });

  it("螺旋：圈與圈之間空一排（看得出是一條螺旋線）", () => {
    const pts: [number, number][] = [];
    for (const p of gappedSpiral()) {
      if (pts.length >= 30) break;
      pts.push(p);
    }
    expect(pts.slice(0, 8)).toEqual([[0, 0], [1, 0], [1, 1], [1, 2], [0, 2], [-1, 2], [-2, 2], [-2, 1]]);
    // 除了螺旋線上前後相接的點，任兩點都不相鄰（上下左右）
    const at = new Map(pts.map((p, i) => [p.join(","), i]));
    pts.forEach(([x, y], i) => {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const j = at.get(`${x + dx},${y + dy}`);
        if (j !== undefined) expect(Math.abs(i - j)).toBe(1);
      }
    });
    // 排進群裡：第一個在螺旋中心，節點之間隔一格
    const L = clusterLayout([ids("a", 30)], { x: 0, y: 0 }, () => true, { inner: "spiral" });
    expect(new Set([...L.pos.values()].map((p) => `${p.x},${p.y}`)).size).toBe(30);
    const a0 = L.pos.get("a0")!;
    const a1 = L.pos.get("a1")!;
    expect([a1.x - a0.x, a1.y - a0.y]).toEqual([2 * GRID, 0]);
  });

  it("樹狀展開：根在最上面，子節點在下一層、上一層放在子節點中間；沒連結的排在樹下面", () => {
    const m = treeCells(["r", "a", "b", "a1", "a2", "b1", "c", "lone"], [["r", "a"], ["r", "b"], ["r", "c"], ["a", "a1"], ["a", "a2"], ["b", "b1"]]);
    // 葉子由左到右隔一格：a1 a2 b1
    expect(m.get("a1")).toEqual([0, 6]);
    expect(m.get("a2")).toEqual([2, 6]);
    expect(m.get("b1")).toEqual([4, 6]);
    expect(m.get("a")).toEqual([0, 3]);
    expect(m.get("b")).toEqual([4, 3]);
    expect(m.get("c")).toEqual([6, 3]);
    expect(m.get("r")).toEqual([2, 0]);
    expect(m.get("lone")![1]).toBeGreaterThan(6);
    // 很深的鏈也排得出來
    const chain = ids("c", 3000);
    const deep = treeCells(chain, chain.slice(1).map((id, i) => [chain[i], id] as [string, string]));
    expect(deep.size).toBe(3000);
  });

  it("不上色的群不佔區塊顏色；上色的群整塊範圍都上色（圓環中間也是）", () => {
    const L = clusterLayout([ids("a", 30), ids("b", 3)], { x: 0, y: 0 }, (i) => i === 0, { arrange: "spiral", inner: "hub" });
    expect(L.blocks.every((b) => b.group === 0)).toBe(true);
    const colored = new Set(L.blocks.map((b) => `${b.bx},${b.by}`));
    for (const b of blocksOf(L, ids("a", 30))) expect(colored.has(b)).toBe(true);
    expect(colored.size).toBeGreaterThan(blocksOf(L, ids("a", 30)).size);
  });

  it("分層：從連結最多的節點開始，相隔幾步就放第幾層；沒有連結的放最後", () => {
    const L = layers(["x", "a", "b", "c", "d", "lone", "p", "q"], [["a", "b"], ["a", "c"], ["a", "d"], ["b", "x"], ["p", "q"]]);
    expect(L).toEqual([["a", "p"], ["b", "c", "d", "q"], ["x"], ["lone"]]);
  });

  it("分層排列：每層一欄、垂直置中，太長的層折成幾欄", () => {
    const L = layerLayout([["a"], ["b", "c", "d"], ids("z", LAYER_ROWS + 2)], { x: 0, y: 0 });
    const tall = LAYER_ROWS;
    expect(L.pos.get("a")).toEqual({ x: GRID / 2, y: (tall - 1) * GRID + GRID / 2 });
    expect(L.pos.get("b")).toEqual({ x: 4 * GRID + GRID / 2, y: (tall - 3) * GRID + GRID / 2 });
    expect(L.pos.get("c")!.y - L.pos.get("b")!.y).toBe(2 * GRID);
    // 第三層 12 個 → 兩欄（10＋2）
    expect(L.pos.get("z0")!.x).toBe(8 * GRID + GRID / 2);
    expect(L.pos.get(`z${LAYER_ROWS}`)!.x).toBe(12 * GRID + GRID / 2);
    expect(L.blocks).toEqual([]);
  });

  it("設定：不認得的值改用預設", () => {
    expect(sanitizeLayout({ source: "none", groups: 13, arrange: "zigzag", inner: "spiral", bg: false })).toEqual({ ...DEFAULT_LAYOUT, source: "none", bg: false });
    expect(sanitizeLayout({ groups: 4, arrange: "keep", inner: "grid" })).toMatchObject({ groups: 4, arrange: "keep", inner: "grid" });
    expect(sanitizeLayout({ arrange: "tree", inner: "tree" })).toMatchObject({ arrange: "tree", inner: "tree" });
  });
});

describe("AI 分群", () => {
  const nodes = [
    { id: "x1", label: "N-01", title: "蘋果", body: "水果" },
    { id: "x2", label: "N-02", title: "香蕉", body: "" },
    { id: "x3", label: "C-01", title: "排序", body: "程式" },
  ];
  it("提示詞列出編號、標題、內文開頭與分群數量", () => {
    const m = buildClusterPrompt(nodes);
    expect(m[0].content).toContain("2～2");
    expect(m[1].content).toContain("N-01｜蘋果｜水果");
    expect(m[1].content).toContain("N-02｜香蕉｜（無內文）");
    expect(groupRange(30)).toEqual({ min: 2, max: 12 });
  });
  it("指定分幾群：提示詞要求剛好幾群，多出來的群併進最後一群", () => {
    const m = buildClusterPrompt([...nodes, { id: "x4", label: "N-04", title: "貓", body: "" }], 3);
    expect(m[0].content).toContain("3～3");
    expect(m[0].content).toContain("剛好分成 3 群");
    const g = parseClusters({ groups: [{ name: "甲", ids: ["N-01"] }, { name: "乙", ids: ["N-02"] }, { name: "丙", ids: ["C-01"] }] }, nodes, 2);
    expect(g).toEqual([{ name: "甲", ids: ["x1"] }, { name: "乙", ids: ["x2", "x3"] }]);
  });
  it("編號轉回 id，重複與不認得的丟掉，空群略過", () => {
    const g = parseClusters(
      { groups: [{ name: "水果", ids: ["N-1", "N02", "N-99"] }, { name: "空", ids: ["N-01"] }, { name: "", ids: ["[C-01]"] }] },
      nodes,
    );
    expect(g).toEqual([
      { name: "水果", ids: ["x1", "x2"] },
      { name: "#2", ids: ["x3"] },
    ]);
    expect(parseClusters({}, nodes)).toEqual([]);
  });
});

describe("二層分群：大群裡再分小塊", () => {
  const sq = (n: number): [number, number][] => Array.from({ length: n }, (_, i) => [(i % 3) * 2, Math.floor(i / 3) * 2]);
  it("子群各自一塊、之間空 SUB_GAP 格，不重疊", () => {
    const out = packSubs([sq(9), sq(4), sq(6), sq(2)], "grid");
    const box = out.map((cs) => ({ x0: Math.min(...cs.map((c) => c[0])), x1: Math.max(...cs.map((c) => c[0])), y0: Math.min(...cs.map((c) => c[1])), y1: Math.max(...cs.map((c) => c[1])) }));
    for (let i = 0; i < box.length; i++)
      for (let j = i + 1; j < box.length; j++) {
        const a = box[i];
        const b = box[j];
        const apart = a.x1 + SUB_GAP < b.x0 || b.x1 + SUB_GAP < a.x0 || a.y1 + SUB_GAP < b.y0 || b.y1 + SUB_GAP < a.y0;
        expect(apart).toBe(true);
      }
  });
  it("直欄排列時子群由上往下疊", () => {
    const out = packSubs([sq(3), sq(3)], "columns");
    expect(Math.min(...out[1].map((c) => c[0]))).toBe(0);
    expect(Math.min(...out[1].map((c) => c[1]))).toBeGreaterThan(Math.max(...out[0].map((c) => c[1])) + SUB_GAP);
  });
  it("有子群的群：每個節點都有位置、不重疊，同一個子群的節點聚在一起", () => {
    const subs = [ids("a", 7), ids("b", 5), ids("c", 3)];
    const L = clusterLayout([subs.flat(), ids("d", 4)], { x: 0, y: 0 }, () => true, { subs: [subs] });
    expect(L.pos.size).toBe(19);
    expect(new Set([...L.pos.values()].map((p) => `${p.x},${p.y}`)).size).toBe(19);
    // a 群任一點到 b 群任一點的距離，大於 a 群內相鄰的距離
    const a = subs[0].map((id) => L.pos.get(id)!);
    const b = subs[1].map((id) => L.pos.get(id)!);
    const minAB = Math.min(...a.flatMap((p) => b.map((q) => Math.hypot(p.x - q.x, p.y - q.y))));
    expect(minAB).toBeGreaterThan(2 * GRID);
  });
  it("只有一個子群時照一般的群排", () => {
    const g = ids("a", 6);
    expect(clusterLayout([g], { x: 0, y: 0 }, () => true, { subs: [[g]] }).pos).toEqual(clusterLayout([g], { x: 0, y: 0 }).pos);
  });
});

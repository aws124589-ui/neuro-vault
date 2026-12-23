/**
 * 版面：區塊上色、固定全部、清除本頁／連結／區塊、AI 排版的排列、助手移動節點與上色區塊、
 * 新的一群節點要放在哪裡。
 */
import { toScreen } from "../../canvas/camera";
import { GRID } from "../../core/constants";
import { nodeLabel as label } from "../../core/node-label";
import * as api from "../../data/api";
import { type Arrange, type ClusterLayout, type Inner, clusterLayout, layerLayout, layers } from "../../graph/cluster-layout";
import { cellKey, freeCells } from "../../graph/free-cells";
import { layoutPins } from "../../graph/pin-all";
import { type ProblemLayout, problemLayout } from "../../graph/problem-layout";
import { blockOf, zoneKey } from "../../graph/zones";
import { t } from "../../i18n";
import { editorState } from "../../state/editor";
import { sfx } from "../../ui/sound";
import { toast } from "../../ui/toast";
import { pickZoneColor } from "../../ui/zone-menu";
import type { GraphEditor } from "../graph-editor";
import type { EditorCore } from "./core";

type LayoutApi = Pick<
  GraphEditor,
  "pinAll" | "allPinned" | "arrangeProblem" | "clearPage" | "removeAllLinks" | "clearZones" | "zoneCount" | "opZone" | "opMove" | "clusterNodes" | "applyClusters" | "arrangeNodes" | "freeCenter"
>;

/** 一列最寬多少，超過就換列 */
const ROW_WIDTH = 2600;
const GAP = 260;

export function createLayout(core: EditorCore) {
  const { graph, st } = core;

  async function editZone(wx: number, wy: number) {
    if (!st.tab) return;
    const { bx, by } = blockOf(wx, wy);
    const current = graph.zones.get(zoneKey(bx, by)) ?? null;
    const s = toScreen(core.view.camera(), wx, wy);
    const color = await pickZoneColor(s.x, s.y, t("zone.title", { x: bx, y: by }), current);
    if (color === undefined || color === current) return;
    core.record(t("hist.zone"));
    await api.tabs.setZone(st.tab.id, bx, by, color);
    core.setZones([...st.zones.filter((z) => z.bx !== bx || z.by !== by), ...(color ? [{ bx, by, color }] : [])]);
    toast(t(color ? "msg.zoneColored" : "msg.zoneCleared"));
    sfx(color ? "zone" : "zoneClear");
  }

  function allPinned() {
    return graph.nodes.length > 0 && graph.nodes.every((n) => n.data.pinned);
  }

  async function pinAll() {
    if (!graph.nodes.length) return;
    await core.flushEdits();
    if (allPinned()) {
      core.record(t("hist.unpinAll"));
      for (const n of graph.nodes) {
        n.data = { ...n.data, pinned: false, x: Math.round(n.x), y: Math.round(n.y) };
        n.vx = n.vy = 0;
      }
      await core.writeAll();
      toast(t("msg.unpinnedAll", { n: graph.nodes.length }));
      sfx("unpin");
    } else {
      core.record(t("hist.pinAll"));
      const spots = layoutPins(graph.nodes.map((n) => ({ id: n.data.id, x: n.x, y: n.y, deg: n.deg, pinned: n.data.pinned })));
      for (const [id, p] of spots) {
        const n = graph.get(id)!;
        n.data = { ...n.data, pinned: true, x: p.x, y: p.y };
        n.vx = n.vy = 0;
      }
      await core.writeAll();
      toast(t("msg.pinnedAll", { n: spots.size }));
      sfx("pin");
    }
    core.refreshPanel();
  }

  /** 問題解決：以 root 為魚頭（樹根）排成魚骨圖或樹狀圖，排好的節點都固定在格子上；root 留在原本的格子 */
  async function arrangeProblem(rootId: string, kind: ProblemLayout) {
    const root = graph.get(rootId);
    if (!root) return;
    await core.flushEdits();
    const rels = graph.links.map((l) => ({ from: l.data.from_id, to: l.data.to_id, type: l.data.type }));
    const cells = problemLayout(kind, rootId, rels);
    if (cells.size < 2) return toast(t("msg.arrangeProblem.none"));
    core.record(t(kind === "fishbone" ? "hist.fishbone" : "hist.problemTree"));
    const ox = Math.floor(root.x / GRID) * GRID + GRID / 2;
    const oy = Math.floor(root.y / GRID) * GRID + GRID / 2;
    const ps: { x: number; y: number }[] = [];
    for (const [id, [cx, cy]] of cells) {
      const n = graph.get(id);
      if (!n) continue;
      const p = { x: ox + cx * GRID, y: oy + cy * GRID };
      n.data = { ...n.data, pinned: true, ...p };
      n.vx = n.vy = 0;
      ps.push(p);
    }
    await core.writeAll();
    graph.heat(0.3);
    core.view.fitTo({ x0: Math.min(...ps.map((p) => p.x)) - GRID * 2, y0: Math.min(...ps.map((p) => p.y)) - GRID, x1: Math.max(...ps.map((p) => p.x)) + GRID * 2, y1: Math.max(...ps.map((p) => p.y)) + GRID * 2.5 });
    toast(t("msg.arrangeProblem", { n: ps.length }));
    sfx("pin");
    core.refreshPanel();
  }

  async function clearPage() {
    if (!st.tab || !graph.nodes.length) return;
    await core.flushEdits();
    core.record(t("hist.clearPage"));
    graph.restore([], []);
    core.select(null);
    editorState.set({ linkFirstId: null, cursorId: null, picked: [] });
    await core.writeAll();
    core.graphChanged();
    toast(t("msg.pageCleared"));
    sfx("clear");
  }

  async function removeAllLinks() {
    if (!st.tab || !graph.links.length) return 0;
    await core.flushEdits();
    await core.savePositions();
    const n = graph.links.length;
    core.record(t("hist.unlinkAll"));
    const gone = new Set(graph.links.map((l) => l.data.id));
    for (const id of gone) graph.removeLink(id);
    // 連結的出處跟著拿掉
    st.citations = st.citations.filter((c) => !gone.has(c.target_id));
    await core.writeAll();
    core.graphChanged();
    toast(t("msg.unlinkedAll", { n }));
    return n;
  }

  async function clearZones() {
    if (!st.tab || !st.zones.length) return 0;
    await core.flushEdits();
    await core.savePositions();
    const n = st.zones.length;
    core.record(t("hist.clearZones"));
    core.setZones([]);
    await core.writeAll();
    core.graphChanged();
    toast(t("msg.zonesCleared", { n }));
    return n;
  }

  /** 連結數由多到少（同數量時照原本的順序） */
  function byDegree(ids: string[]) {
    const deg = new Map<string, number>();
    for (const l of graph.links) for (const id of [l.data.from_id, l.data.to_id]) deg.set(id, (deg.get(id) ?? 0) + 1);
    return ids.map((id, i) => ({ id, i, d: deg.get(id) ?? 0 })).sort((a, b) => b.d - a.d || a.i - b.i).map((x) => x.id);
  }

  /** 把各群固定排好（從目前所有節點的左上角開始），再把視角移過去、縮放到整個看得到；回傳排列結果 */
  function placeGroups(groups: string[][], colored: (i: number) => boolean, arrange: Arrange, inner: Inner, subs: (string[][] | undefined)[] = []) {
    const links = graph.links.map((l) => [l.data.from_id, l.data.to_id] as [string, string]);
    return place((origin) => clusterLayout(groups, origin, colored, { arrange, inner, links, subs }));
  }

  /** 依排列結果固定節點，再把視角移過去、縮放到整個看得到 */
  function place(layout: (origin: { x: number; y: number }) => ClusterLayout) {
    if (!graph.nodes.length) return null;
    const origin = { x: Math.min(...graph.nodes.map((x) => x.x)), y: Math.min(...graph.nodes.map((x) => x.y)) };
    const L = layout(origin);
    for (const [id, p] of L.pos) {
      const node = graph.get(id);
      if (!node) continue;
      node.data = { ...node.data, x: p.x, y: p.y, pinned: true };
      node.x = p.x;
      node.y = p.y;
      node.vx = node.vy = 0;
    }
    const ps = [...L.pos.values()];
    if (ps.length) core.view.fitTo({ x0: Math.min(...ps.map((p) => p.x)) - GRID, y0: Math.min(...ps.map((p) => p.y)) - GRID, x1: Math.max(...ps.map((p) => p.x)) + GRID, y1: Math.max(...ps.map((p) => p.y)) + GRID * 1.5 });
    return L;
  }

  const out: LayoutApi = {
    pinAll: () => pinAll().catch(core.fail),
    allPinned,
    arrangeProblem: (id, kind) => arrangeProblem(id, kind).catch(core.fail),
    clearPage: () => clearPage().catch(core.fail),
    removeAllLinks: () => removeAllLinks().catch((e) => (core.fail(e), 0)),
    clearZones: () => clearZones().catch((e) => (core.fail(e), 0)),
    zoneCount: () => st.zones.length,
    async opZone(blocks, color) {
      if (!st.tab) return 0;
      const c = color?.toLowerCase() ?? null;
      const todo = blocks.filter(([bx, by]) => (graph.zones.get(zoneKey(bx, by)) ?? null) !== c);
      if (!todo.length) return 0;
      core.record(t("hist.zone"));
      for (const [bx, by] of todo) await api.tabs.setZone(st.tab.id, bx, by, c);
      const gone = new Set(todo.map(([bx, by]) => zoneKey(bx, by)));
      core.setZones([...st.zones.filter((z) => !gone.has(zoneKey(z.bx, z.by))), ...(c ? todo.map(([bx, by]) => ({ bx, by, color: c })) : [])]);
      return todo.length;
    },
    async opMove(ids, to) {
      const ns = ids.map((id) => graph.get(id)).filter((n): n is NonNullable<typeof n> => !!n);
      const target = "near" in to ? graph.get(to.near) : null;
      if (!ns.length || ("near" in to && !target)) return 0;
      const moving = new Set(ns.map((n) => n.data.id));
      const taken = new Set(graph.nodes.filter((n) => n.data.pinned && !moving.has(n.data.id)).map((n) => cellKey(Math.floor(n.x / GRID), Math.floor(n.y / GRID))));
      const start = target ? { cx: Math.floor(target.x / GRID), cy: Math.floor(target.y / GRID) } : (to as { cx: number; cy: number });
      const cells = freeCells(start, ns.length, taken, target ? { skipStart: true } : { exact: true });
      if (!cells.length) return 0;
      core.record(t("hist.assistMove"));
      ns.slice(0, cells.length).forEach((n, i) => core.pinTo(n.data.id, cells[i].cx * GRID, cells[i].cy * GRID));
      const c = cells[0];
      core.view.flyTo(c.cx * GRID + GRID / 2, c.cy * GRID + GRID / 2);
      return cells.length;
    },
    clusterNodes: () => graph.nodes.map((n) => ({ id: n.data.id, label: label(n.data), title: n.data.title, body: n.data.body })),
    async applyClusters(groups, opts) {
      if (!st.tab) return 0;
      await core.flushEdits();
      await core.savePositions();
      core.record(t("hist.cluster"));
      let n = 0;
      for (const g of groups)
        for (const id of g.ids) {
          const node = graph.get(id);
          if (!node || !g.color) continue;
          if (opts.nodeColor) node.data = { ...node.data, color: g.color.toLowerCase() };
          n++;
        }
      if (opts.arrange !== "keep") {
        const order = (ids: string[]) => (opts.inner === "grid" ? ids : byDegree(ids));
        const L = placeGroups(
          groups.map((g) => order(g.ids)),
          (i) => opts.bg && !!groups[i].color,
          opts.arrange,
          opts.inner,
          groups.map((g) => g.subs?.map(order)),
        );
        if (L && opts.bg) {
          const a = L.area;
          const keep = st.zones.filter((z) => z.bx < a.bx0 || z.bx > a.bx1 || z.by < a.by0 || z.by > a.by1);
          core.setZones([...keep, ...L.blocks.map((b) => ({ bx: b.bx, by: b.by, color: groups[b.group].color!.toLowerCase() }))]);
        }
      }
      await core.writeAll();
      core.graphChanged();
      core.refreshPanel();
      return n;
    },
    async arrangeNodes(arrange) {
      if (!st.tab || !graph.nodes.length) return 0;
      await core.flushEdits();
      await core.savePositions();
      core.record(t("hist.arrange"));
      const ids = byDegree(graph.nodes.map((n) => n.data.id));
      if (arrange === "columns") place((o) => layerLayout(layers(ids, graph.links.map((l) => [l.data.from_id, l.data.to_id])), o));
      else if (arrange === "tree") placeGroups([ids], () => false, "grid", "tree");
      else placeGroups([ids], () => false, arrange, arrange === "center" ? "hub" : arrange === "spiral" ? "spiral" : "grid");
      await core.writeAll();
      core.graphChanged();
      core.refreshPanel();
      return ids.length;
    },
    freeCenter(r) {
      if (!graph.nodes.length) return { x: st.tab?.anchor.x ?? 0, y: st.tab?.anchor.y ?? 0 };
      // 只看最下面那一列（最低的節點往上一個群的高度內）
      const bottom = Math.max(...graph.nodes.map((n) => n.y));
      const row = graph.nodes.filter((n) => n.y >= bottom - 2 * r - GAP);
      const left = Math.min(...graph.nodes.map((n) => n.x));
      const right = Math.max(...row.map((n) => n.x));
      const top = Math.min(...row.map((n) => n.y));
      if (right + 2 * r + GAP - left > ROW_WIDTH) return { x: Math.round(left + r), y: Math.round(bottom + r * 0.8 + GAP) };
      return { x: Math.round(right + r + GAP), y: Math.round(top + r * 0.8) };
    },
  };

  return { api: out, editZone };
}

/**
 * 激活、多選（右鍵拖曳框選）與批量操作，以及「移到…」／背包放下時等使用者點畫布位置。
 */
import type { Point } from "../../canvas/camera";
import { ZONE } from "../../core/constants";
import { nodeLabel as label } from "../../core/node-label";
import type { GNode } from "../../graph/model";
import { gridSpots } from "../../graph/place";
import { layoutPins } from "../../graph/pin-all";
import { blockOf } from "../../graph/zones";
import { t } from "../../i18n";
import { editorState } from "../../state/editor";
import { toast } from "../../ui/toast";
import type { GraphEditor } from "../graph-editor";
import { type EditorCore, cellCenter } from "./core";

type PickApi = Pick<
  GraphEditor,
  | "toggleActive"
  | "isActive"
  | "clearActive"
  | "setActive"
  | "picked"
  | "clearPicked"
  | "setPicked"
  | "pickColor"
  | "pickPin"
  | "pickDelete"
  | "pickActivate"
  | "pickDeactivate"
  | "pickMove"
  | "placeFor"
>;

export function createPick(core: EditorCore) {
  const { graph } = core;

  function toggleActive(id: string) {
    const n = graph.get(id);
    if (!n) return;
    const cur = editorState.get().active;
    const on = !cur.includes(id);
    editorState.set({ active: on ? [...cur, id] : cur.filter((x) => x !== id) });
    toast(on ? t("msg.activated", { label: label(n.data), n: cur.length + 1 }) : t("msg.deactivated", { label: label(n.data) }));
    core.refreshPanel();
  }

  /** 多選中還存在的節點 */
  function pickedNodes() {
    return editorState.get().picked.flatMap((id) => graph.get(id) ?? []);
  }

  /** 「移到…」、背包放下：等使用者點畫布上的位置，點了呼叫它 */
  let placing: ((w: Point) => void) | null = null;
  function startPlace(hint: string, cb: (w: Point) => void) {
    placing = cb;
    core.canvas.classList.add("placing");
    toast(hint);
  }
  function stopPlace() {
    placing = null;
    core.canvas.classList.remove("placing");
  }
  function placeAt(w: Point) {
    // 依目前的位置由上而下、由左而右排，方陣裡的順序看起來和原本差不多
    const ns = pickedNodes().sort((a, b) => a.y - b.y || a.x - b.x);
    if (!ns.length) return;
    const b = blockOf(w.x, w.y);
    const inZone = core.st.zones.some((z) => z.bx === b.bx && z.by === b.by);
    const center = inZone ? { x: b.bx * ZONE + ZONE / 2, y: b.by * ZONE + ZONE / 2 } : { x: cellCenter(w.x), y: cellCenter(w.y) };
    const spots = gridSpots(ns.length, center);
    core.record(t("hist.moveN", { n: ns.length }));
    ns.forEach((n, i) => {
      n.vx = n.vy = 0;
      core.patchNode(n.data.id, { x: spots[i].x, y: spots[i].y, pinned: true }, true);
    });
    toast(t(inZone ? "msg.movedZone" : "msg.movedHere", { n: ns.length }));
    core.refreshPanel();
  }

  /** 拖曳多選中的節點時，其他多選節點相對於它的位置（整組一起移動） */
  let groupDrag: { id: string; offs: [string, number, number][] } | null = null;

  const inBox = (a: Point, b: Point) => {
    const [x0, x1] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
    const [y0, y1] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
    return (n: GNode) => n.x >= x0 && n.x <= x1 && n.y >= y0 && n.y <= y1;
  };

  const api: PickApi = {
    toggleActive,
    isActive: (id) => editorState.get().active.includes(id),
    clearActive() {
      if (!editorState.get().active.length) return;
      editorState.set({ active: [] });
      core.refreshPanel();
    },
    setActive(ids, on) {
      const cur = editorState.get().active;
      const next = on ? [...cur, ...ids.filter((x) => !cur.includes(x) && graph.get(x))] : cur.filter((x) => !ids.includes(x));
      editorState.set({ active: next });
      core.refreshPanel();
    },
    picked: () => pickedNodes().map((n) => n.data.id),
    clearPicked() {
      if (editorState.get().picked.length) editorState.set({ picked: [] });
    },
    setPicked(ids) {
      editorState.set({ picked: ids.filter((id) => graph.get(id)) });
    },
    pickColor(color) {
      const v = color.toLowerCase();
      const ns = pickedNodes().filter((n) => n.data.color !== v);
      if (!ns.length) return;
      core.record(t("hist.colorN", { n: ns.length }));
      for (const n of ns) core.patchNode(n.data.id, { color: v });
      core.refreshPanel();
    },
    pickPin(on) {
      const ns = pickedNodes().filter((n) => n.data.pinned !== on);
      if (!ns.length) return toast(t(on ? "msg.pickAllPinned" : "msg.pickNonePinned"));
      core.record(t(on ? "hist.pinN" : "hist.unpinN", { n: ns.length }));
      if (on) {
        // 分到附近的空格（和「固定全部」一樣），其他節點的位置都當成占用
        const todo = new Set(ns.map((n) => n.data.id));
        const spots = layoutPins(graph.nodes.map((n) => ({ id: n.data.id, x: n.x, y: n.y, deg: n.deg, pinned: !todo.has(n.data.id) })));
        for (const n of ns) {
          const p = spots.get(n.data.id) ?? { x: cellCenter(n.x), y: cellCenter(n.y) };
          n.vx = n.vy = 0;
          core.patchNode(n.data.id, { x: p.x, y: p.y, pinned: true }, true);
        }
      } else for (const n of ns) core.patchNode(n.data.id, { pinned: false, x: Math.round(n.x), y: Math.round(n.y) }, true);
      toast(t(on ? "msg.pinnedAll" : "msg.unpinnedAll", { n: ns.length }));
      core.refreshPanel();
    },
    pickDelete: () => core.removeMany(pickedNodes().map((n) => n.data.id)).catch(core.fail),
    pickActivate() {
      const cur = editorState.get().active;
      const add = pickedNodes()
        .map((n) => n.data.id)
        .filter((id) => !cur.includes(id));
      if (!add.length) return toast(t("msg.marqueeNone"));
      editorState.set({ active: [...cur, ...add] });
      toast(t("msg.marqueeAdded", { add: add.length, n: cur.length + add.length }));
      core.refreshPanel();
    },
    pickDeactivate() {
      const ids = new Set(pickedNodes().map((n) => n.data.id));
      const cur = editorState.get().active;
      const next = cur.filter((id) => !ids.has(id));
      if (next.length === cur.length) return toast(t("msg.pickNoneActive"));
      editorState.set({ active: next });
      toast(t("ov.deactivatedN", { n: cur.length - next.length }));
      core.refreshPanel();
    },
    pickMove() {
      if (!pickedNodes().length) return;
      startPlace(t("msg.placeHint", { n: pickedNodes().length }), placeAt);
    },
    placeFor: startPlace,
  };

  return {
    api,
    toggleActive,
    /** 正在等使用者點位置：取出要呼叫的函式並結束等待；沒有在等時回傳 null */
    takePlace() {
      const cb = placing;
      if (cb) stopPlace();
      return cb;
    },
    /** 右鍵或 Esc：取消等待位置。有在等時回傳 true */
    cancelPlace() {
      if (!placing) return false;
      stopPlace();
      toast(t("msg.placeCancel"));
      return true;
    },
    /** 拖曳節點：拖的是多選中的節點時整組一起移動，彼此的相對位置不變 */
    drag(n: GNode, w: Point) {
      const picked = editorState.get().picked;
      if (!groupDrag && picked.length > 1 && picked.includes(n.data.id))
        groupDrag = { id: n.data.id, offs: pickedNodes().flatMap((m): [string, number, number][] => (m === n ? [] : [[m.data.id, m.x - n.x, m.y - n.y]])) };
      if (groupDrag?.id === n.data.id)
        for (const [mid, dx, dy] of groupDrag.offs) {
          const m = graph.get(mid);
          if (m) m.drag = { x: w.x + dx, y: w.y + dy };
        }
    },
    /** 拖曳結束：回傳跟著一起移動的其他節點 */
    dragEnd(id: string): GNode[] {
      const group = groupDrag?.id === id ? groupDrag.offs.flatMap(([mid]) => graph.get(mid) ?? []) : [];
      groupDrag = null;
      return group;
    },
    /** Shift＋左鍵拖曳的框：框到的節點加進激活 */
    marquee(a: Point, b: Point) {
      const cur = editorState.get().active;
      const inside = inBox(a, b);
      const add = graph.nodes.filter((n) => inside(n) && !cur.includes(n.data.id)).map((n) => n.data.id);
      if (!add.length) return toast(t("msg.marqueeNone"));
      editorState.set({ active: [...cur, ...add] });
      toast(t("msg.marqueeAdded", { add: add.length, n: cur.length + add.length }));
      core.refreshPanel();
    },
    /** 右鍵拖曳的框：多選（add 時加選） */
    pickMarquee(a: Point, b: Point, add: boolean) {
      const cur = add ? editorState.get().picked : [];
      const inside = inBox(a, b);
      const hit = graph.nodes.filter((n) => inside(n) && !cur.includes(n.data.id)).map((n) => n.data.id);
      if (!hit.length && add) return toast(t("msg.marqueeNone"));
      editorState.set({ picked: [...cur, ...hit] });
      toast(hit.length ? t("msg.picked", { n: cur.length + hit.length }) : t("msg.pickNone"));
    },
    /** 換分頁：清掉拖曳與等待位置 */
    reset() {
      groupDrag = null;
      stopPlace();
    },
  };
}

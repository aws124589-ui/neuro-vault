/**
 * 邊答邊建圖的草稿：串流解析出的節點、連結與內文補充先畫在圖上，使用者勾選後才寫入知識庫。
 */
import type { Point } from "../../canvas/camera";
import type { DraftDraw } from "../../canvas/draw-graph";
import type { Ref } from "../../ai/graph-stream";
import { activeConfig } from "../../ai/client";
import { nodeLabel as label } from "../../core/node-label";
import * as api from "../../data/api";
import { isSealedNode } from "../../data/types";
import { t } from "../../i18n";
import { toast } from "../../ui/toast";
import { DraftLayer } from "../drafts";
import type { DraftTreeItem, GraphEditor } from "../graph-editor";
import { type TreeEdge, type TreeNode, buildTree } from "../draft-tree";
import { statusOf } from "../../core/problem";
import type { EditorCore } from "./core";

type DraftApi = Pick<GraphEditor, "draftAdd" | "draftView" | "draftAccept" | "draftDiscard" | "draftForget" | "draftPick" | "onDraftClick" | "draftPicked">;

/** 資料夾式索引最多列出幾個既有節點（相連的範圍很大時） */
const TREE_MAX = 60;

export function createDrafts(core: EditorCore) {
  const { graph } = core;
  const drafts = new DraftLayer(
    (id) => graph.get(id) ?? null,
    () => graph.nodes,
  );
  let onClick: ((key: string | null) => void) | null = null;
  /** 這次對話直接寫入的節點（索引裡標成「新」，沒有加入／不要的按鈕） */
  const recentIds = new Set<string>();

  /** 資料夾式索引：草稿、直接寫入的節點，加上和它們相連的既有節點（從它們往外走，最多 TREE_MAX 個） */
  function tree(): DraftTreeItem[] {
    const seeds = new Set<string>();
    for (const e of drafts.edges) for (const r of [e.a, e.b]) if (r.kind === "node" && graph.get(r.id)) seeds.add(r.id);
    for (const n of drafts.nodes) for (const id of n.basis) if (graph.get(id)) seeds.add(id);
    for (const b of drafts.bodies) if (graph.get(b.id)) seeds.add(b.id);
    for (const id of recentIds) if (graph.get(id)) seeds.add(id);
    if (!seeds.size && !drafts.nodes.length) return [];
    const inSet = new Set<string>();
    const queue = [...seeds];
    while (queue.length && inSet.size < TREE_MAX) {
      const id = queue.shift()!;
      if (inSet.has(id)) continue;
      inSet.add(id);
      for (const other of core.linkedTo(id)) if (!inSet.has(other)) queue.push(other);
    }
    const dk = (key: string) => `d:${key}`;
    const nodes: TreeNode[] = [
      ...[...inSet].map((id) => ({ id, type: graph.get(id)!.data.type, isNew: recentIds.has(id) })),
      ...drafts.nodes.map((n) => ({ id: dk(n.key), type: n.type ?? "note", isNew: true })),
    ];
    const edges: TreeEdge[] = [
      ...graph.links.filter((l) => inSet.has(l.data.from_id) && inSet.has(l.data.to_id)).map((l) => ({ a: l.data.from_id, b: l.data.to_id, rel: l.data.type })),
      ...drafts.edges.map((e) => ({ a: e.a.kind === "node" ? e.a.id : dk(e.a.key), b: e.b.kind === "node" ? e.b.id : dk(e.b.key), rel: e.rel })),
    ];
    const byKey = new Map(drafts.nodes.map((n) => [dk(n.key), n]));
    return buildTree(nodes, edges).map((r) => {
      const d = byKey.get(r.id);
      if (d) return { state: "draft" as const, key: d.key, depth: r.depth, last: r.last, guides: r.guides, title: d.title, type: d.type ?? "note", status: null, label: "" };
      const n = graph.get(r.id)!.data;
      return { state: recentIds.has(r.id) ? ("recent" as const) : ("node" as const), id: r.id, depth: r.depth, last: r.last, guides: r.guides, title: n.title, type: n.type, status: statusOf(n), label: label(n) };
    });
  }

  function draw(): DraftDraw | null {
    if (drafts.empty) return null;
    const links: DraftDraw["links"] = [];
    for (const e of drafts.edges) {
      const a = drafts.point(e.a);
      const b = drafts.point(e.b);
      if (a && b) links.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y, born: e.born });
    }
    return { nodes: drafts.nodes.map((n) => ({ key: n.key, title: n.title, x: n.x, y: n.y, born: n.born, picked: n.key === drafts.picked })), links };
  }

  async function accept(nodeKeys: string[], edgeIdx: number[], bodyIdx: number[] = []) {
    const tab = core.st.tab;
    if (!tab) return;
    const keep = drafts.nodes.filter((n) => nodeKeys.includes(n.key));
    const extra = new Set(edgeIdx);
    const addBodies = drafts.bodies.filter((b, i) => bodyIdx.includes(i) && graph.get(b.id));
    if (!keep.length && !extra.size && !addBodies.length) return;
    core.record(t("hist.draft"));
    for (const b of addBodies) {
      const cur = graph.get(b.id)!.data.body.trimEnd();
      core.patchNode(b.id, { body: cur ? `${cur}\n\n${b.text}` : b.text }, true);
    }
    drafts.bodies = drafts.bodies.filter((b) => !addBodies.includes(b));
    const model = activeConfig().model;
    const idOf = new Map<string, string>();
    for (const n of keep) {
      const created = await api.nodes.create({ tab_id: tab.id, type: n.type, x: n.x, y: n.y, title: n.title, body: n.body, ai_model: model });
      graph.addNode(created);
      idOf.set(n.key, created.id);
    }
    const resolve = (r: Ref) => (r.kind === "node" ? (graph.get(r.id) ? r.id : null) : (idOf.get(r.key) ?? null));
    let links = 0;
    const done = new Set<number>();
    for (const [i, e] of drafts.edges.entries()) {
      const between = e.a.kind === "node" && e.b.kind === "node";
      if (between && !extra.has(i)) continue;
      const a = resolve(e.a);
      const b = resolve(e.b);
      if (!a || !b) continue;
      done.add(i);
      if (graph.linkBetween(a, b)) continue;
      // 問題解決的關係有方向：a（新節點）→ b（上一層）
      const r = await api.relations.create(a, b, e.rel ?? "related", { created_by: "ai", ai_model: model, note: e.why });
      graph.addLink(r);
      links++;
    }
    // 還沒建立的關聯（另一端是還沒加入的草稿）：加入的這端改指向新節點，之後加入另一端時照樣連上
    const asNode = (r: Ref): Ref => (r.kind === "draft" && idOf.has(r.key) ? { kind: "node", id: idOf.get(r.key)! } : r);
    drafts.edges = drafts.edges.filter((_, i) => !done.has(i)).map((e) => ({ ...e, a: asNode(e.a), b: asNode(e.b) }));
    drafts.remove(keep.map((n) => n.key));
    core.graphChanged();
    toast(addBodies.length ? t("msg.draftAddedBody", { nodes: keep.length, links, bodies: addBodies.length }) : t("msg.draftAdded", { nodes: keep.length, links }));
  }

  /** 取消在圖上選取的草稿；原本有選取時回傳 true */
  function unpick() {
    if (!drafts.picked) return false;
    drafts.picked = null;
    onClick?.(null);
    return true;
  }

  const out: DraftApi = {
    draftAdd(ev) {
      const now = performance.now();
      if (ev.type === "node") drafts.addNode(ev.node, now, core.view.viewCenter());
      else if (ev.type === "link") drafts.addLink(ev.link, now);
      // 文件／對話節點的內容不能編輯，不接受補內文
      else if (ev.type === "body" && !isSealedNode(graph.get(ev.id)?.data ?? { type: "" })) drafts.addBody(ev.id, ev.text, now);
    },
    draftView() {
      const title = (r: Ref) => (r.kind === "node" ? (graph.get(r.id)?.data.title ?? "") : (drafts.nodes.find((n) => n.key === r.key)?.title ?? ""));
      return {
        nodes: drafts.nodes.map((n) => ({ key: n.key, title: n.title, body: n.body, basis: n.basis })),
        links: drafts.edges.flatMap((e, index) => (e.a.kind === "node" && e.b.kind === "node" ? [{ index, a: title(e.a), b: title(e.b), why: e.why }] : [])),
        bodies: drafts.bodies.flatMap((b, index) => {
          const n = graph.get(b.id);
          return n ? [{ index, id: b.id, title: `${label(n.data)} ${n.data.title}`, text: b.text }] : [];
        }),
        picked: drafts.picked,
        tree: tree(),
      };
    },
    draftAccept: (keys, edges, bodies) => accept(keys, edges, bodies).catch(core.fail),
    draftDiscard(keys, edges, bodies) {
      if (!keys && !edges && !bodies) {
        drafts.clear();
        recentIds.clear();
        return;
      }
      if (keys?.length) drafts.remove(keys);
      if (edges?.length) drafts.edges = drafts.edges.filter((_, i) => !edges.includes(i));
      if (bodies?.length) drafts.bodies = drafts.bodies.filter((_, i) => !bodies.includes(i));
    },
    draftForget: () => recentIds.clear(),
    draftPick(key, leftInset = 0) {
      drafts.picked = key;
      const n = drafts.nodes.find((x) => x.key === key);
      if (n) core.view.flyTo(n.x, n.y, leftInset);
    },
    onDraftClick(cb) {
      onClick = cb;
    },
    draftPicked: () => drafts.picked,
  };

  return {
    api: out,
    draw,
    /**
     * 在畫布上點了一下：點到草稿就切換選取（再點一次取消）並回傳 true；
     * 點到其他地方時取消草稿的選取、回傳 false（讓一般的點擊繼續處理）。
     */
    click(id: string | null, w: Point): boolean {
      if (!id) {
        const k = drafts.hit(w);
        if (k) {
          drafts.picked = drafts.picked === k ? null : k;
          onClick?.(drafts.picked);
          return true;
        }
      }
      unpick();
      return false;
    },
    /** Esc：取消草稿的選取；原本有選取時回傳 true */
    unpick,
    clear: () => {
      drafts.clear();
      recentIds.clear();
    },
    /** 直接寫入建立了節點 */
    recent: (id: string) => recentIds.add(id),
  };
}

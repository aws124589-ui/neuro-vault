/**
 * AI 對圖的修改：AI 助手的代操作、AI 自動處理新增節點與連結、向量連結、AI 內文的套用，
 * 以及給助手看的節點與區塊資料。每一步各自一個復原點（整批的另外說明）。
 */
import { activeConfig, aiReady } from "../../ai/client";
import { PALETTE } from "../../canvas/colors";
import { GRID } from "../../core/constants";
import { nodeLabel as label, toLabel } from "../../core/node-label";
import { CAUSE, QUESTION, SOLUTION, statusOf } from "../../core/problem";
import * as api from "../../data/api";
import { isSealedNode } from "../../data/types";
import { t } from "../../i18n";
import { editorState } from "../../state/editor";
import { renderIndex } from "../../ui/index-list";
import { toast } from "../../ui/toast";
import type { GraphEditor } from "../graph-editor";
import { type EditorCore, FOCUS_ZOOM } from "./core";

type AssistApi = Pick<
  GraphEditor,
  | "assistNodes"
  | "assistZones"
  | "assistBody"
  | "findNode"
  | "opAdd"
  | "opGrow"
  | "opLink"
  | "opRename"
  | "opPin"
  | "opBody"
  | "opNote"
  | "autoAdd"
  | "autoLink"
  | "linkMany"
  | "isLinked"
  | "aiBodyContext"
  | "applyAiBody"
  | "applyAiBodies"
>;

/** 給助手看類型與狀態的節點（問題解決） */
const PROBLEM_KINDS = [QUESTION, CAUSE, SOLUTION];

export function createAssist(core: EditorCore): AssistApi {
  const { graph, st } = core;
  return {
    assistNodes: () =>
      graph.nodes.map((n) => ({
        label: label(n.data),
        title: n.data.title,
        cx: Math.floor(n.x / GRID),
        cy: Math.floor(n.y / GRID),
        pinned: n.data.pinned,
        ...(PROBLEM_KINDS.includes(n.data.type) ? { kind: n.data.type, status: statusOf(n.data) } : {}),
      })),
    assistZones: () => st.zones.map((z) => ({ bx: z.bx, by: z.by, color: z.color })),
    assistBody(id) {
      const n = graph.get(id);
      if (!n || isSealedNode(n.data)) return null;
      const links = [...core.linkedTo(id)].flatMap((x) => {
        const m = graph.get(x);
        return m ? [`${label(m.data)}｜${m.data.title}`] : [];
      });
      return { label: label(n.data), title: n.data.title, body: n.data.body, links };
    },
    findNode(ref) {
      const r = ref.trim();
      const lb = toLabel(r);
      const byLabel = lb ? graph.nodes.find((n) => label(n.data) === lb) : undefined;
      if (byLabel) return byLabel.data.id;
      const low = r.replace(/^[「『"“]|[」』"”]$/g, "").toLowerCase();
      return graph.nodes.find((n) => n.data.title.trim().toLowerCase() === low)?.data.id ?? null;
    },
    async opAdd(title, body) {
      if (!st.tab) return null;
      const c = core.view.viewCenter();
      core.record(t("hist.add"));
      const n = await api.nodes.create({
        tab_id: st.tab.id,
        x: c.x + Math.random() * 120 - 60,
        y: c.y + Math.random() * 120 - 60,
        title: title.slice(0, 200),
        body,
        ai_model: aiReady() ? activeConfig().model : null,
        color: PALETTE[graph.nodes.length % PALETTE.length],
      });
      graph.addNode(n);
      core.select(n.id);
      core.view.flyTo(n.x, n.y, 0, FOCUS_ZOOM);
      core.graphChanged();
      toast(t("msg.added", { label: label(n) }));
      return n.id;
    },
    async opGrow(from, type, rel, title, body) {
      if (!st.tab) return null;
      const p = graph.get(from ?? "");
      const c = p ?? core.view.viewCenter();
      const d = p ? 120 : 60;
      core.record(t("hist.add"));
      const n = await api.nodes.create({
        tab_id: st.tab.id,
        type,
        x: c.x + Math.random() * d * 2 - d,
        y: c.y + Math.random() * d * 2 - d,
        title: title.slice(0, 200),
        body,
        ai_model: aiReady() ? activeConfig().model : null,
        color: PALETTE[graph.nodes.length % PALETTE.length],
      });
      graph.addNode(n);
      // 父節點排好版時，新節點放進附近的空位並固定（和右鍵「新增原因」相同）
      await core.settleNew(n.id, p ? from : null, rel);
      core.select(n.id);
      const m = graph.get(n.id)!;
      core.view.flyTo(m.x, m.y, 0, FOCUS_ZOOM);
      core.graphChanged();
      toast(t("msg.added", { label: label(n) }));
      return n.id;
    },
    async opLink(a, b, on) {
      const na = graph.get(a);
      const nb = graph.get(b);
      if (!na || !nb || a === b) return false;
      const existing = graph.linkBetween(a, b);
      if (!!existing === on) return false;
      if (on) {
        core.record(t("hist.link"));
        graph.addLink(await api.relations.create(a, b));
        toast(t("op.linked", { a: label(na.data), b: label(nb.data) }));
      } else {
        core.record(t("hist.unlink"));
        await api.relations.remove(existing!.data.id);
        graph.removeLink(existing!.data.id);
        toast(t("op.unlinked", { a: label(na.data), b: label(nb.data) }));
      }
      core.graphChanged();
      return true;
    },
    opRename(id, title) {
      const n = graph.get(id);
      if (!n || !title.trim() || n.data.title === title) return;
      core.record(t("hist.edit", { name: core.nameOf(id) }));
      core.resetEditUndo();
      core.patchNode(id, { title: title.slice(0, 200) }, true);
      renderIndex(graph.nodes, editorState.get().selectedId, editorState.get().cursorId);
      core.refreshPanel();
    },
    opPin(id, on) {
      const n = graph.get(id);
      if (n && n.data.pinned !== on) core.togglePin(id);
    },
    opBody(id, text, how) {
      const n = graph.get(id);
      if (!n || isSealedNode(n.data) || !text.trim()) return false;
      const cur = n.data.body.trimEnd();
      const next = how === "append" && cur ? `${cur}\n\n${text}` : text;
      if (next === n.data.body) return false;
      core.record(t("hist.edit", { name: core.nameOf(id) }));
      core.resetEditUndo();
      core.patchNode(id, { body: next }, true);
      core.refreshPanel();
      return true;
    },
    async opNote(a, b, note) {
      const l = graph.linkBetween(a, b);
      if (!l || l.data.note === note) return false;
      await core.flushEdits();
      await core.savePositions();
      core.record(t("hist.note"));
      l.data = { ...l.data, note };
      await core.writeAll();
      core.graphChanged();
      return true;
    },
    async autoAdd(title, body, near, confidence) {
      if (!st.tab) return null;
      // 給多個節點時放在它們中間（線索推理的發現節點），只給一個時放在它旁邊
      const ends = (Array.isArray(near) ? near : near ? [near] : []).map((id) => graph.get(id)).filter((n): n is NonNullable<typeof n> => !!n);
      const p = ends.length ? { x: ends.reduce((s, n) => s + n.x, 0) / ends.length, y: ends.reduce((s, n) => s + n.y, 0) / ends.length } : core.view.viewCenter();
      const a = Math.random() * Math.PI * 2;
      const d = ends.length > 1 ? 30 + Math.random() * 30 : 140 + Math.random() * 60;
      core.record(t("hist.add"));
      const n = await api.nodes.create({
        tab_id: st.tab.id,
        x: p.x + Math.cos(a) * d,
        y: p.y + Math.sin(a) * d,
        title: title.slice(0, 200),
        body,
        ai_model: aiReady() ? activeConfig().model : "ai",
        confidence: confidence ?? null,
        color: PALETTE[graph.nodes.length % PALETTE.length],
      });
      graph.addNode(n);
      core.graphChanged();
      return n.id;
    },
    async autoLink(a, b, why) {
      if (a === b || !graph.get(a) || !graph.get(b) || graph.linkBetween(a, b)) return false;
      core.record(t("hist.link"));
      graph.addLink(await api.relations.create(a, b, "related", { created_by: "ai", ai_model: aiReady() ? activeConfig().model : null, note: why }));
      core.graphChanged();
      return true;
    },
    async linkMany(items, origin) {
      if (!st.tab || !items.length) return 0;
      core.record(t("hist.vecLink", { n: items.length }));
      const made = await api.relations.createMany(items.map((i) => ({ from_id: i.a, to_id: i.b, origin: { created_by: "ai", ...origin(i.s), confidence: i.s } })));
      for (const r of made) graph.addLink(r);
      core.graphChanged();
      return made.length;
    },
    isLinked: (a, b) => !!graph.linkBetween(a, b),
    aiBodyContext(id) {
      const n = graph.get(id);
      if (!n) return null;
      const active = editorState.get().active.filter((x) => x !== id && graph.get(x));
      const linked = graph.links.flatMap((l) => (l.data.from_id === id ? [l.data.to_id] : l.data.to_id === id ? [l.data.from_id] : []));
      const ids = (active.length ? active : linked).slice(0, 12);
      const refs = ids.map((x) => {
        const m = graph.get(x)!.data;
        const note = graph.linkBetween(id, x)?.data.note || undefined;
        return { label: label(m), title: m.title, body: m.body, note };
      });
      return { title: n.data.title, body: n.data.body, refs, source: active.length ? "active" : linked.length ? "linked" : "none", type: n.data.type };
    },
    applyAiBody(id, text, how) {
      const n = graph.get(id);
      if (!n || isSealedNode(n.data)) return;
      core.record(t("hist.aiBody", { name: core.nameOf(id) }));
      core.resetEditUndo();
      const cur = n.data.body.trimEnd();
      core.patchNode(id, { body: how === "append" && cur ? `${cur}\n\n${text}` : text }, true);
      core.refreshPanel();
      toast(t(how === "append" ? "msg.aiAppended" : "msg.aiReplaced"));
    },
    /** 一次寫入很多節點的 AI 內文（總覽的一鍵補齊）：整批一個復原點；回傳實際寫入幾個 */
    async applyAiBodies(bodies) {
      const ids = [...bodies.keys()].filter((id) => {
        const n = graph.get(id);
        return n && !isSealedNode(n.data);
      });
      if (!ids.length) return 0;
      await core.flushEdits();
      core.record(t("hist.aiBodyN", { n: ids.length }));
      core.resetEditUndo();
      for (const id of ids) core.patchNode(id, { body: bodies.get(id)! });
      await core.flushEdits();
      core.refreshPanel();
      return ids.length;
    },
  };
}

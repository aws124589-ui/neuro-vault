/**
 * 對話整理：整批加入整理出的節點、對話節點與原始對話、對話路徑的標示。
 */
import { nodeLabel as label, prefixOf } from "../../core/node-label";
import { type Source, isChatNode } from "../../data/types";
import { chatPathFrom } from "../../doc/chat-graph";
import { t } from "../../i18n";
import { toast } from "../../ui/toast";
import type { GraphEditor } from "../graph-editor";
import type { EditorCore } from "./core";

type ChatApi = Pick<GraphEditor, "addContent" | "chatOrganized" | "chatOf" | "openChatNode" | "chatPath" | "toggleChatPath" | "onOpenChat">;

export function createChat(core: EditorCore, sourceOfNode: (id: string) => Source | undefined) {
  const { graph, st } = core;

  /** 對話節點 → 對話 id（第一個附件的來源） */
  function chatOf(nodeId: string): string | null {
    const n = graph.get(nodeId);
    if (!n || !isChatNode(n.data)) return null;
    const s = sourceOfNode(nodeId);
    return s?.kind === "chat" ? s.uri : null;
  }

  const out: ChatApi = {
    async addContent(c, what) {
      if (!st.tab) return;
      await core.flushEdits();
      await core.savePositions();
      core.record(what);
      const top = new Map<string, number>();
      for (const n of graph.nodes) top.set(prefixOf(n.data.type), Math.max(top.get(prefixOf(n.data.type)) ?? 0, n.data.seq));
      for (const n of c.nodes) {
        const seq = (top.get(prefixOf(n.type)) ?? 0) + 1;
        top.set(prefixOf(n.type), seq);
        graph.addNode({ ...n, seq, tab_id: st.tab.id });
      }
      for (const r of c.relations) graph.addLink(r);
      for (const s of c.sources) if (!st.sources.some((x) => x.id === s.id)) st.sources.push(s);
      st.attachments.push(...c.attachments);
      st.citations.push(...c.citations);
      await core.writeAll();
      core.graphChanged();
    },
    chatOrganized(chatId) {
      const source = st.sources.find((s) => s.kind === "chat" && s.uri === chatId) ?? null;
      const linked = source ? st.attachments.flatMap((a) => (a.source_id === source.id ? [graph.get(a.node_id)] : [])).filter((n) => !!n) : [];
      const overviews = linked.filter((n) => !isChatNode(n.data)).map((n) => label(n.data));
      const chatNode = linked.find((n) => isChatNode(n.data))?.data.id ?? null;
      return { source, overviews, chatNode };
    },
    chatOf,
    openChatNode(id) {
      const chat = chatOf(id);
      if (chat) st.openChat?.(chat, null);
      else toast(t("panel.chatNode.missing"));
    },
    chatPath(id) {
      const p = chatPathFrom(
        id,
        graph.links.map((l) => l.data),
      );
      return p ? { steps: p.path.length - 1, on: st.chatPathOn === id } : null;
    },
    toggleChatPath(id) {
      const p = st.chatPathOn === id ? null : chatPathFrom(id, graph.links.map((l) => l.data));
      st.chatPathOn = p ? id : null;
      st.onStep = null;
      st.highlight = p ? { nodes: new Set(p.path), path: p.path, why: p.notes.map((n, i) => (i ? t("chat.org.why", { n: n || "?" }) : "")), focus: null } : null;
      core.refreshPanel();
    },
    onOpenChat(cb) {
      st.openChat = cb;
    },
  };

  return { api: out, chatOf };
}

/**
 * 相關文檔（附件）、出處、文件節點與個人知識庫節點，以及給問答看的分頁內容。
 */
import { PALETTE } from "../../canvas/colors";
import { locLabel, parseDocInput } from "../../core/locator";
import { nodeLabel as label } from "../../core/node-label";
import * as api from "../../data/api";
import { type ChatFile, FILE_NODE, type Source, isFileNode, isSealedNode } from "../../data/types";
import { pt } from "../../ai/prompts";
import { t } from "../../i18n";
import { editorState } from "../../state/editor";
import type { CiteView, DocView } from "../../ui/node-panel";
import { type OpenOptions, openPdf } from "../../ui/pdf-viewer";
import { toast } from "../../ui/toast";
import type { GraphEditor } from "../graph-editor";
import { fileSourceIndex, fileSourceOf, loadFileNodes, withFileBody } from "../file-nodes";
import type { EditorCore } from "./core";

type DocsApi = Pick<GraphEditor, "addFileNode" | "addKbNode" | "addDoc" | "removeDoc" | "openDoc" | "docsOf" | "citesOf" | "openCite" | "qaContext">;

function docIcon(s: Source | undefined): string {
  if (s?.kind === "chat") return "💬";
  const uri = s?.uri ?? "";
  const ext = (/\.([a-z0-9]{1,5})$/i.exec(uri.split(/[?#]/)[0]) ?? [])[1]?.toLowerCase() ?? "";
  if (/^(png|jpe?g|gif|webp|bmp|svg|ico)$/.test(ext)) return "🖼";
  if (ext === "pdf") return "📕";
  if (/^(mp4|webm|mov|mkv|avi|mp3|wav)$/.test(ext)) return "🎞";
  if (/^(docx?|xlsx?|pptx?|csv|odt)$/.test(ext)) return "📝";
  if (/^(txt|md|json|log|html?)$/.test(ext)) return "📄";
  if (s?.kind === "url") return /youtube\.com|youtu\.be|bilibili\.com/.test(uri) ? "🎞" : "🌐";
  return ext ? "📎" : "📁";
}

const isPdf = (s: Source | undefined) => !!s && s.kind === "file" && (s.mime === "application/pdf" || /\.pdf$/i.test(s.uri ?? ""));

export function createDocs(core: EditorCore) {
  const { graph, st } = core;

  /** 文件／對話節點指向的來源（第一個附件） */
  const sourceOfNode = (id: string) => fileSourceOf(id, st.attachments, st.sources);

  /** 文件節點的檔案文字（讀過的用快取）；讀不到時是 null */
  async function fileTextOf(id: string): Promise<string | null> {
    const n = graph.get(id);
    if (!n || !isSealedNode(n.data)) return null;
    if ((await loadFileNodes([n.data], sourceOfNode)).length) return null;
    return withFileBody(n.data, sourceOfNode).body;
  }

  /** 開啟來源：本機 PDF 用內建檢視器並跳到指定頁，其他交給系統。 */
  function openSource(s: Source, page: number | null, opt?: OpenOptions) {
    if (isPdf(s)) return void openPdf(s.id, s.title, page, opt);
    api.sources.open(s.id).catch(core.fail);
  }

  /** 新加的附件與它的來源記進目前分頁 */
  function keep(a: (typeof st.attachments)[number], s: Source) {
    st.attachments.push(a);
    if (!st.sources.some((x) => x.id === s.id)) st.sources.push(s);
  }

  async function addFileNode(file: ChatFile, from: string | null = null): Promise<string | null> {
    if (!st.tab) return null;
    const base = graph.get(from ?? editorState.get().selectedId) ?? core.view.viewCenter();
    core.record(t("hist.addFile"));
    const n = await api.nodes.create({
      tab_id: st.tab.id,
      type: FILE_NODE,
      x: base.x + Math.random() * 90 - 45,
      y: base.y + Math.random() * 90 - 45,
      title: file.name,
      color: PALETTE[graph.nodes.length % PALETTE.length],
    });
    graph.addNode(n);
    const [a, s] = await api.attachments.add({
      node_id: n.id,
      label: "",
      kind: "file",
      uri: file.path,
      title: file.name,
      loc_kind: "none",
      loc_start: null,
      loc_end: null,
      loc_anchor: null,
    });
    keep(a, s);
    await core.settleNew(n.id, from);
    core.graphChanged();
    toast(t("msg.fileNodeAdded", { label: label(n), name: file.name }));
    return n.id;
  }

  async function addKbNode(p: Parameters<GraphEditor["addKbNode"]>[0]): Promise<string | null> {
    if (!st.tab) return null;
    const base = core.view.viewCenter();
    core.record(t("hist.addKb"));
    const n = await api.nodes.create({
      tab_id: st.tab.id,
      x: base.x + Math.random() * 120 - 60,
      y: base.y + Math.random() * 120 - 60,
      title: p.title,
      body: p.body,
      color: PALETTE[graph.nodes.length % PALETTE.length],
    });
    graph.addNode(n);
    if (p.file) {
      const [a, s] = await api.attachments.add({
        node_id: n.id,
        label: "",
        kind: "file",
        uri: p.file.path,
        title: p.file.name,
        loc_kind: p.file.n != null ? p.file.loc_kind : "none",
        loc_start: p.file.n,
        loc_end: p.file.end ?? p.file.n,
        loc_anchor: null,
      });
      keep(a, s);
    }
    core.select(n.id, true);
    core.graphChanged();
    toast(t("msg.kbNodeAdded", { label: label(n) }));
    return n.id;
  }

  async function addDoc(nodeId: string, raw: string) {
    const d = parseDocInput(raw);
    if (!d) return;
    core.record(t("hist.addDoc"));
    const [a, s] = await api.attachments.add({
      node_id: nodeId,
      label: d.label,
      kind: d.kind,
      uri: d.uri,
      title: d.title,
      loc_kind: d.loc_kind,
      loc_start: d.loc_start,
      loc_end: d.loc_end,
      loc_anchor: d.loc_anchor,
    });
    keep(a, s);
    core.refreshPanel();
    toast(t("msg.docAdded"));
  }

  async function removeDoc(id: string) {
    const a = st.attachments.find((x) => x.id === id);
    if (!a) return;
    core.record(t("hist.removeDoc"));
    await api.attachments.remove(id);
    st.attachments = st.attachments.filter((x) => x.id !== id);
    if (!st.attachments.some((x) => x.source_id === a.source_id)) st.sources = st.sources.filter((s) => s.id !== a.source_id);
    core.refreshPanel();
  }

  function citesOf(nodeId: string): CiteView[] {
    return st.citations
      .filter((c) => c.target_id === nodeId)
      .map((c) => {
        const s = st.sources.find((x) => x.id === c.source_id);
        return { id: c.id, title: s?.title ?? t("node.sourceGone"), loc: locLabel(c), icon: docIcon(s), byAi: c.created_by === "ai", quote: c.quote };
      })
      .sort((a, b) => a.title.localeCompare(b.title) || (a.loc > b.loc ? 1 : -1));
  }

  function docsOf(nodeId: string): DocView[] {
    return st.attachments
      .filter((a) => a.node_id === nodeId)
      .sort((a, b) => a.position - b.position)
      .map((a) => {
        const s = st.sources.find((x) => x.id === a.source_id);
        return {
          id: a.id,
          label: a.label || s?.title || t("node.unnamed"),
          loc: locLabel(a),
          icon: docIcon(s),
          hint: s?.kind === "chat" ? t("panel.chat.open") : (s?.uri ?? t("node.noLocation")),
        };
      });
  }

  const out: DocsApi = {
    addFileNode: (file, from) =>
      addFileNode(file, from).catch((e) => {
        core.fail(e);
        return null;
      }),
    addKbNode: (p) =>
      addKbNode(p).catch((e) => {
        core.fail(e);
        return null;
      }),
    addDoc: (nodeId, raw) => void addDoc(nodeId, raw).catch(core.fail),
    removeDoc: (id) => void removeDoc(id).catch(core.fail),
    openDoc(id) {
      const a = st.attachments.find((x) => x.id === id);
      const s = st.sources.find((x) => x.id === a?.source_id);
      // 本機 PDF 用內建檢視器，才能跳到附件記錄的頁碼
      if (a && s && isPdf(s)) return void openPdf(s.id, a.label || s.title, a.loc_kind === "page" ? a.loc_start : null);
      if (s?.kind === "chat" && s.uri) return st.openChat?.(s.uri, null);
      api.attachments.open(id).catch(core.fail);
    },
    docsOf,
    citesOf,
    openCite(id) {
      const c = st.citations.find((x) => x.id === id);
      const s = st.sources.find((x) => x.id === c?.source_id);
      if (!c || !s) return toast(t("msg.citeMissing"));
      if (!s.uri) return toast(t("msg.citeNoPath", { name: s.title }));
      if (s.kind === "chat") return st.openChat?.(s.uri, c.loc_kind === "message" ? c.loc_start : null);
      const paged = c.loc_kind === "page";
      openSource(s, paged ? c.loc_start : null, { end: paged ? c.loc_end : null, quote: c.quote });
    },
    qaContext: () => ({
      nodes: (() => {
        const src = fileSourceIndex(st.attachments, st.sources);
        return graph.nodes.map((n) => withFileBody(n.data, src));
      })(),
      loadFiles: () => loadFileNodes(graph.nodes.map((n) => n.data), fileSourceIndex(st.attachments, st.sources)),
      filePath: (id) => (isFileNode(graph.get(id)?.data ?? { type: "" }) ? (sourceOfNode(id)?.uri ?? null) : null),
      relations: graph.links.map((l) => l.data),
      citeText: (id) => citesOf(id).map((c) => `${c.title}${c.loc ? ` ${c.loc}` : ""}${c.quote ? pt("p.quote", { s: c.quote.slice(0, 80) }) : ""}`),
      linked: (a, b) => !!graph.linkBetween(a, b),
      textOf: (id) => {
        const d = graph.get(id)?.data;
        const n = d && withFileBody(d, sourceOfNode);
        return n ? [n.title, n.body, ...citesOf(id).map((c) => c.quote)].join("\n") : "";
      },
    }),
  };

  return { api: out, sourceOfNode, fileTextOf };
}

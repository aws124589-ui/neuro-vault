/**
 * 把分析結果組成一份 v4 資料（一個新分頁），交給「匯入（加成新分頁）」寫進知識庫。
 * 這樣就沿用匯入時的參照檢查，不需要另一套寫入邏輯。
 */
import { PALETTE } from "../canvas/colors";
import type { Attachment, Citation, ExportFile, Node, Relation, Source } from "../data/types";
import type { Analysis } from "./pipeline";
import { t as tr } from "../i18n";

export interface FileInfo {
  path: string;
  name: string;
  size: number;
  mime: string;
  pageCount: number | null;
}

export interface BuildOptions {
  /** 要保留的概念（analysis.concepts 的索引） */
  keep: number[];
  /** 使用者改過的標題（索引 → 標題） */
  titles: Record<number, string>;
  file: FileInfo;
  model: string;
  now: number;
  newId: () => string;
  /** 畫面可視區域，用來算出新分頁一開始的視角 */
  view: { w: number; h: number };
  appVersion: string;
  /** 排法：ring＝圍著總覽一圈（預設）；line＝由左到右一排、每 LINE_WRAP 個換列（時間線）。line 時節點都固定 */
  layout?: "ring" | "line";
  /** 新分頁的名稱（沒給時用「📄 檔名」） */
  tabName?: string;
}

/** 時間線一列排幾個 */
export const LINE_WRAP = 8;
const LINE_DX = 220;
const LINE_DY = 200;

const OVERVIEW_COLOR = "#b06bff";

export function buildImportFile(a: Analysis, o: BuildOptions): ExportFile {
  const tabId = o.newId();
  const idx = [...o.keep].sort((x, y) => x - y);
  const n = idx.length;
  const R = Math.max(260, n * 26);
  const ai = { created_by: "ai", ai_model: o.model, confidence: null, created_at: o.now, updated_at: o.now };

  const source: Source = {
    id: o.newId(),
    tab_id: tabId,
    kind: "file",
    uri: o.file.path,
    storage: "external",
    stored_name: null,
    title: o.file.name,
    mime: o.file.mime,
    size: o.file.size,
    sha256: null,
    page_count: o.file.pageCount,
    created_at: o.now,
    updated_at: o.now,
  };

  let body = a.summary || tr("doc.noSummary");
  if (a.warns.length) body += `\n\n${tr("doc.warnNote", { list: a.warns.join(tr("qa.check.sep")) })}`;
  const overview: Node = {
    id: o.newId(),
    tab_id: tabId,
    seq: 1,
    type: "document",
    title: a.title.slice(0, 40),
    body,
    color: OVERVIEW_COLOR,
    x: 0,
    y: 0,
    pinned: true,
    ...ai,
  };

  // 同一段抽出的概念同色，方便看出來自文件的哪個部分
  const secs = [...new Set(idx.map((i) => a.concepts[i].sec))].sort((x, y) => x - y);
  const byIndex = new Map<number, Node>();
  const nodes: Node[] = [overview];
  idx.forEach((i, j) => {
    const c = a.concepts[i];
    const ang = -Math.PI / 2 + (j * Math.PI * 2) / n;
    const line = o.layout === "line";
    const lx = (j % LINE_WRAP) * LINE_DX - ((Math.min(n, LINE_WRAP) - 1) * LINE_DX) / 2;
    const ly = 220 + Math.floor(j / LINE_WRAP) * LINE_DY;
    const node: Node = {
      id: o.newId(),
      tab_id: tabId,
      seq: j + 2,
      type: "note",
      title: (o.titles[i]?.trim() || c.title).slice(0, 40),
      body: c.summary,
      color: PALETTE[secs.indexOf(c.sec) % PALETTE.length],
      x: Math.round(line ? lx : Math.cos(ang) * R),
      y: Math.round(line ? ly : Math.sin(ang) * R * 0.8),
      pinned: line,
      ...ai,
      created_at: o.now + j + 1,
      updated_at: o.now + j + 1,
    };
    byIndex.set(i, node);
    nodes.push(node);
  });

  const rel = (x: Node, y: Node, note: string): Relation => {
    const [from, to] = x.id < y.id ? [x, y] : [y, x];
    return { id: o.newId(), tab_id: tabId, from_id: from.id, to_id: to.id, type: "related", note, ...ai };
  };
  const relations: Relation[] = [...byIndex.values()].map((c) => rel(overview, c, ""));
  for (const l of a.links) {
    const x = byIndex.get(l.a);
    const y = byIndex.get(l.b);
    if (x && y) relations.push(rel(x, y, l.reason));
  }

  const cite = (target: Node, loc: { loc_kind: string; loc_start: number | null; loc_end: number | null; quote?: string }): Citation => ({
    id: o.newId(),
    target_kind: "node",
    target_id: target.id,
    source_id: source.id,
    loc_kind: loc.loc_kind,
    loc_start: loc.loc_start,
    loc_end: loc.loc_end,
    loc_anchor: null,
    quote: loc.quote ?? "",
    ...ai,
  });
  const citations: Citation[] = [cite(overview, { loc_kind: "none", loc_start: null, loc_end: null })];
  for (const [i, node] of byIndex) for (const loc of a.concepts[i].locs) citations.push(cite(node, loc));

  const attachment: Attachment = {
    id: o.newId(),
    node_id: overview.id,
    source_id: source.id,
    label: "",
    position: 0,
    loc_kind: "none",
    loc_start: null,
    loc_end: null,
    loc_anchor: null,
    created_at: o.now,
    updated_at: o.now,
  };

  const z = Math.max(0.3, Math.min(1, (o.view.w - 80) / (2 * R + 360), (o.view.h - 220) / (1.6 * R + 300)));
  return {
    format: "neurovault",
    version: 4,
    exported_at: o.now,
    app_version: o.appVersion,
    active_tab: tabId,
    crypto: null,
    types: [],
    tabs: [
      {
        id: tabId,
        name: (o.tabName ?? "📄 " + o.file.name.replace(/\.[^.]+$/, "")).slice(0, 24),
        position: 0,
        locked: false,
        file_storage: "link",
        anchor: { x: 0, y: 0 },
        camera: { x: o.view.w / 2, y: o.view.h / 2 + 20, z },
        zones: [],
        created_at: o.now,
        updated_at: o.now,
      },
    ],
    tab_secrets: [],
    nodes,
    relations,
    sources: [source],
    attachments: [attachment],
    citations,
  };
}

/**
 * 自動整理檔案「新增至目前分頁」：把一個檔案的結果（buildImportFile）換成目前分頁的內容，整群平移到 center（節點固定）。
 * 編號由 graph-editor.addContent 接著分頁裡現有的往下編。
 */
export function toContent(f: ExportFile, tabId: string, center: { x: number; y: number }): { nodes: Node[]; relations: Relation[]; sources: Source[]; attachments: Attachment[]; citations: Citation[] } {
  const xs = f.nodes.map((n) => n.x);
  const ys = f.nodes.map((n) => n.y);
  const dx = center.x - (Math.max(...xs) + Math.min(...xs)) / 2;
  const dy = center.y - (Math.max(...ys) + Math.min(...ys)) / 2;
  return {
    nodes: f.nodes.map((n) => ({ ...n, tab_id: tabId, x: Math.round(n.x + dx), y: Math.round(n.y + dy), pinned: true })),
    relations: f.relations.map((r) => ({ ...r, tab_id: tabId })),
    sources: f.sources.map((s) => ({ ...s, tab_id: tabId })),
    attachments: f.attachments,
    citations: f.citations,
  };
}

/** 一群的半徑（放到目前分頁時找空位用） */
export function groupRadius(f: ExportFile): number {
  const xs = f.nodes.map((n) => n.x);
  const ys = f.nodes.map((n) => n.y);
  return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2 + 80;
}

/**
 * 自動整理檔案「全部進同一個新分頁」：把每個檔案各自做好的一份（buildImportFile 的結果）合成一個分頁。
 * 每個檔案一群，依序由左到右排、一列 cols 群就換列；節點都固定（不然力導向會把各群推在一起），編號依序重排。
 */
export function mergeImportFiles(files: ExportFile[], name: string, view: { w: number; h: number }): ExportFile | null {
  if (!files.length) return null;
  const base = files[0];
  const tabId = base.tabs[0].id;
  const box = files.map((f) => {
    const xs = f.nodes.map((n) => n.x);
    const ys = f.nodes.map((n) => n.y);
    return { x0: Math.min(...xs), y0: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  });
  const GAP = 360;
  const cols = Math.max(1, Math.ceil(Math.sqrt(files.length)));
  const colW = Math.max(...box.map((b) => b.w)) + GAP;
  const rowH: number[] = [];
  box.forEach((b, i) => {
    const r = Math.floor(i / cols);
    rowH[r] = Math.max(rowH[r] ?? 0, b.h + GAP);
  });
  const rowY = rowH.map((_, r) => rowH.slice(0, r).reduce((a, h) => a + h, 0));
  const out: ExportFile = { ...base, tabs: [{ ...base.tabs[0], name: name.slice(0, 24) }], nodes: [], relations: [], sources: [], attachments: [], citations: [] };
  let seq = 0;
  files.forEach((f, i) => {
    const ox = (i % cols) * colW - box[i].x0;
    const oy = rowY[Math.floor(i / cols)] - box[i].y0;
    for (const n of [...f.nodes].sort((a, b) => a.seq - b.seq)) out.nodes.push({ ...n, tab_id: tabId, seq: ++seq, x: Math.round(n.x + ox), y: Math.round(n.y + oy), pinned: true });
    out.relations.push(...f.relations.map((r) => ({ ...r, tab_id: tabId })));
    out.sources.push(...f.sources.map((s) => ({ ...s, tab_id: tabId })));
    out.attachments.push(...f.attachments);
    out.citations.push(...f.citations);
  });
  // 視角：看得到全部
  const xs = out.nodes.map((n) => n.x);
  const ys = out.nodes.map((n) => n.y);
  const w = Math.max(...xs) - Math.min(...xs) + 400;
  const h = Math.max(...ys) - Math.min(...ys) + 400;
  const z = Math.max(0.15, Math.min(1, (view.w - 80) / w, (view.h - 220) / h));
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
  const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
  out.tabs[0].camera = { x: view.w / 2 - cx * z, y: view.h / 2 + 20 - cy * z, z };
  return out;
}

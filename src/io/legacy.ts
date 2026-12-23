/**
 * 判斷匯入檔的格式，並把舊版（單檔 HTML 的原型）JSON 轉成 v4。
 * 轉換規則見 docs/data-format.md §5。純函式：不讀檔、不寫資料庫，方便測試。
 */
import { PALETTE } from "../canvas/colors";
import { parseDocInput } from "../core/locator";
import type { Attachment, Citation, ExportFile, Node, Relation, Source, Tab, Zone } from "../data/types";
import { t as tr } from "../i18n";

export type ImportMode = "replace" | "append";

export interface Converted {
  file: ExportFile;
  /** replace：完整備份，取代整個知識庫；append：單張圖或挑選的分頁，加成新分頁 */
  mode: ImportMode;
  /** 哪一種來源格式（顯示給使用者） */
  /** tabs：v4 但只有挑選的分頁（scope = tabs） */
  kind: "v4" | "tabs" | "v3" | "single";
  /** 轉換時的說明（略過、辨識到的特殊內容等） */
  notes: string[];
}

export interface ConvertEnv {
  now: number;
  newId: () => string;
  appVersion: string;
}

const HEX = /^#[0-9a-f]{6}$/i;
const TAB_NAME_MAX = 24;
const TUTORIAL_NAME = "📖 使用說明";
/** 旗艦版文件分析的總覽節點內文 */
const AI_OVERVIEW = /來源檔案：(.+)\n整理日期：.*（旗艦版 AI 文件分析，模型 (.+?)）/;
/** 旗艦版文件分析概念節點最後一段的出處 */
const AI_CITES = /\n\n出處：([^\n]+)$/;

// ---- 舊版結構（只列出會用到的欄位） ----
interface LegacyNode {
  id?: unknown;
  x?: unknown;
  y?: unknown;
  title?: unknown;
  body?: unknown;
  color?: unknown;
  created?: unknown;
  pinned?: unknown;
  docs?: unknown;
}
interface LegacyGraph {
  anchor?: { x?: unknown; y?: unknown };
  nodes?: unknown;
  links?: unknown;
  zones?: unknown;
}
interface LegacyTab {
  id?: unknown;
  name?: unknown;
  data?: LegacyGraph;
  cam?: { x?: unknown; y?: unknown; z?: unknown } | null;
  protected?: unknown;
  tutorial?: unknown;
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** 判斷格式並轉換。無法辨識時丟出錯誤。 */
export function convertImport(json: unknown, fileName: string, env: ConvertEnv): Converted {
  const d = json as Record<string, unknown> | null;
  if (d && d.format === "neurovault") {
    if (d.version !== 4) throw new Error(tr("legacy.newer", { v: String(d.version) }));
    // 只匯出挑選的分頁的檔案：加入成新分頁，不取代（Rust 匯入時換新的 id）
    if (d.scope === "tabs") return { file: d as unknown as ExportFile, mode: "append", kind: "tabs", notes: [] };
    return { file: d as unknown as ExportFile, mode: "replace", kind: "v4", notes: [] };
  }
  const out = emptyFile(env);
  const notes: string[] = [];
  if (d && Array.isArray(d.tabs)) {
    let position = 0;
    for (const t of d.tabs as LegacyTab[]) {
      if (isTutorial(t)) {
        notes.push(tr("legacy.skipTutorial", { name: str(t.name) }));
        continue;
      }
      const id = convertTab(t, position++, out, notes, env);
      if (t.id === d.active) out.active_tab = id;
    }
    out.active_tab ??= out.tabs[0]?.id ?? null;
    return { file: out, mode: "replace", kind: "v3", notes };
  }
  if (d && Array.isArray(d.nodes)) {
    const name = fileName.replace(/\.json$/i, "").replace(/^neurovault-?/i, "").slice(0, TAB_NAME_MAX) || tr("legacy.importName");
    out.active_tab = convertTab({ name, data: d as LegacyGraph }, 0, out, notes, env);
    return { file: out, mode: "append", kind: "single", notes };
  }
  throw new Error(tr("legacy.unknown"));
}

function emptyFile(env: ConvertEnv): ExportFile {
  return {
    format: "neurovault",
    version: 4,
    exported_at: env.now,
    app_version: env.appVersion,
    active_tab: null,
    crypto: null,
    types: [],
    tabs: [],
    tab_secrets: [],
    nodes: [],
    relations: [],
    sources: [],
    attachments: [],
    citations: [],
  };
}

/** 舊版匯出時不會寫入 tutorial 標記，只能用名稱加上節點 id（T-xx）判斷。 */
function isTutorial(t: LegacyTab): boolean {
  const nodes = Array.isArray(t.data?.nodes) ? (t.data!.nodes as LegacyNode[]) : [];
  return (t.tutorial === true || str(t.name) === TUTORIAL_NAME) && nodes.length > 0 && nodes.every((n) => /^T-\d+$/.test(str(n?.id)));
}

/** 轉換一個分頁，結果加進 out。回傳新分頁的 id。 */
function convertTab(t: LegacyTab, position: number, out: ExportFile, notes: string[], env: ConvertEnv): string {
  const data: LegacyGraph = t.data ?? {};
  const tabId = env.newId();
  const name = str(t.name).trim().slice(0, TAB_NAME_MAX) || tr("legacy.tabName");
  const anchor = data.anchor && num(data.anchor.x) && num(data.anchor.y) ? { x: data.anchor.x, y: data.anchor.y } : { x: 0, y: 0 };

  const zones: Zone[] = [];
  if (data.zones && typeof data.zones === "object") {
    for (const [k, v] of Object.entries(data.zones as Record<string, unknown>)) {
      const m = /^(-?\d+),(-?\d+)$/.exec(k);
      if (m && typeof v === "string" && HEX.test(v)) zones.push({ bx: +m[1], by: +m[2], color: v.toLowerCase() });
    }
  }

  // ---- 節點 ----
  const idMap = new Map<string, Node>();
  const pendingSeq: Node[] = [];
  let maxSeq = 0;
  const rawNodes = Array.isArray(data.nodes) ? (data.nodes as LegacyNode[]) : [];
  rawNodes.forEach((n, j) => {
    const oldId = n && (typeof n.id === "string" || typeof n.id === "number") ? String(n.id) : "";
    if (!oldId) return;
    if (idMap.has(oldId)) {
      notes.push(tr("legacy.dupNode", { name, id: oldId }));
      return;
    }
    const m = /(\d+)/.exec(oldId);
    const color = typeof n.color === "string" && HEX.test(n.color) ? n.color.toLowerCase() : PALETTE[j % PALETTE.length];
    const created = num(n.created) ? n.created : env.now;
    const node: Node = {
      id: env.newId(),
      tab_id: tabId,
      seq: m ? parseInt(m[1], 10) : 0,
      type: "note",
      title: str(n.title),
      body: str(n.body),
      color,
      x: num(n.x) ? n.x : anchor.x + ((j % 10) - 5) * 20,
      y: num(n.y) ? n.y : anchor.y + (Math.floor(j / 10) - 2) * 20,
      pinned: !!n.pinned,
      created_by: "human",
      ai_model: null,
      confidence: null,
      created_at: created,
      updated_at: created,
    };
    if (node.seq) maxSeq = Math.max(maxSeq, node.seq);
    else pendingSeq.push(node);
    idMap.set(oldId, node);
    out.nodes.push(node);
    convertDocs(n.docs, node, out, env);
  });
  for (const n of pendingSeq) n.seq = ++maxSeq;

  // ---- 關係 ----
  const seen = new Set<string>();
  let dropped = 0;
  for (const l of Array.isArray(data.links) ? (data.links as { a?: unknown; b?: unknown }[]) : []) {
    const a = idMap.get(String(l?.a));
    const b = idMap.get(String(l?.b));
    if (!a || !b || a === b) {
      dropped++;
      continue;
    }
    const [from, to] = a.id < b.id ? [a, b] : [b, a];
    const key = from.id + "|" + to.id;
    if (seen.has(key)) continue;
    seen.add(key);
    const created = Math.max(a.created_at, b.created_at);
    const rel: Relation = {
      id: env.newId(),
      tab_id: tabId,
      from_id: from.id,
      to_id: to.id,
      type: "related",
      note: "",
      created_by: "legacy",
      ai_model: null,
      confidence: null,
      created_at: created,
      updated_at: created,
    };
    out.relations.push(rel);
  }
  if (dropped) notes.push(tr("legacy.badLinks", { name, n: dropped }));

  convertAiAnalysis(tabId, name, [...idMap.values()], out, notes, env);

  const nodes = [...idMap.values()];
  const created = nodes.length ? Math.min(...nodes.map((n) => n.created_at)) : env.now;
  const cam = t.cam && num(t.cam.x) && num(t.cam.y) && num(t.cam.z) ? { x: t.cam.x, y: t.cam.y, z: t.cam.z } : null;
  const tab: Tab = {
    id: tabId,
    name,
    position,
    locked: !!t.protected,
    file_storage: "link",
    anchor,
    camera: cam,
    zones,
    created_at: created,
    updated_at: created,
  };
  if (t.protected) notes.push(tr("legacy.protected", { name }));
  out.tabs.push(tab);
  return tabId;
}

/** 舊版「相關文檔」→ 來源＋附件（同分頁同一個 uri 共用來源）。 */
function convertDocs(docs: unknown, node: Node, out: ExportFile, env: ConvertEnv) {
  if (!Array.isArray(docs)) return;
  let position = 0;
  for (const d of docs as { path?: unknown; name?: unknown }[]) {
    if (!d || typeof d.path !== "string" || !d.path.trim()) continue;
    const parsed = parseDocInput(d.path);
    if (!parsed) continue;
    let src = out.sources.find((s) => s.tab_id === node.tab_id && s.kind === parsed.kind && s.uri === parsed.uri);
    if (!src) {
      src = {
        id: env.newId(),
        tab_id: node.tab_id,
        kind: parsed.kind,
        uri: parsed.uri,
        storage: "external",
        stored_name: null,
        title: str(d.name).trim() || parsed.title,
        mime: null,
        size: null,
        sha256: null,
        page_count: null,
        created_at: node.created_at,
        updated_at: node.created_at,
      } satisfies Source;
      out.sources.push(src);
    }
    const att: Attachment = {
      id: env.newId(),
      node_id: node.id,
      source_id: src.id,
      label: str(d.name).trim(),
      position: position++,
      loc_kind: parsed.loc_kind,
      loc_start: parsed.loc_start,
      loc_end: parsed.loc_end,
      loc_anchor: parsed.loc_anchor,
      created_at: node.created_at,
      updated_at: node.created_at,
    };
    out.attachments.push(att);
  }
}

/** 旗艦版出處標籤 → 位置；無法解析時回傳 null。 */
export function parseCiteLabel(label: string): Pick<Citation, "loc_kind" | "loc_start" | "loc_end"> | null {
  const s = label.trim();
  let m = /^p\.(\d+)(?:[–-](\d+))?$/.exec(s);
  if (m) return { loc_kind: "page", loc_start: +m[1], loc_end: m[2] ? +m[2] : null };
  m = /^投影片 ?(\d+)(?:[–-](\d+))?$/.exec(s);
  if (m) return { loc_kind: "slide", loc_start: +m[1], loc_end: m[2] ? +m[2] : null };
  if (/^第 ?\d+ ?部分$/.test(s) || s === "圖片") return { loc_kind: "none", loc_start: null, loc_end: null };
  return null;
}

/** §5.4：辨識旗艦版「文件分析」產生的分頁，把內文裡的出處轉成結構化的出處。 */
function convertAiAnalysis(tabId: string, tabName: string, nodes: Node[], out: ExportFile, notes: string[], env: ConvertEnv) {
  let overview: Node | undefined;
  let m: RegExpExecArray | null = null;
  for (const n of nodes) {
    m = AI_OVERVIEW.exec(n.body);
    if (m) {
      overview = n;
      break;
    }
  }
  if (!overview || !m) return;
  const [, fileName, model] = m;
  const aiModel = model.trim();
  const source: Source = {
    id: env.newId(),
    tab_id: tabId,
    kind: "file",
    uri: null,
    storage: "external",
    stored_name: null,
    title: fileName.trim(),
    mime: null,
    size: null,
    sha256: null,
    page_count: null,
    created_at: overview.created_at,
    updated_at: overview.created_at,
  };
  out.sources.push(source);
  const cite = (target: Node, loc: Pick<Citation, "loc_kind" | "loc_start" | "loc_end">) =>
    out.citations.push({
      id: env.newId(),
      target_kind: "node",
      target_id: target.id,
      source_id: source.id,
      ...loc,
      loc_anchor: null,
      quote: "",
      created_by: "ai",
      ai_model: aiModel,
      confidence: null,
      created_at: target.created_at,
      updated_at: target.created_at,
    });

  overview.type = "document";
  overview.created_by = "ai";
  overview.ai_model = aiModel;
  cite(overview, { loc_kind: "none", loc_start: null, loc_end: null });

  let count = 0;
  for (const n of nodes) {
    if (n === overview) continue;
    const c = AI_CITES.exec(n.body);
    if (!c) continue;
    const labels = c[1].split("、").map((s) => s.trim()).filter(Boolean);
    const locs = labels.map(parseCiteLabel);
    locs.forEach((loc) => loc && cite(n, loc));
    n.created_by = "ai";
    n.ai_model = aiModel;
    // 全部都解析成功，出處已經轉成結構化資料，才從內文移除
    if (locs.every(Boolean)) n.body = n.body.slice(0, c.index);
    count++;
  }
  notes.push(tr("legacy.aiDoc", { name: tabName, n: count, file: fileName.trim() }));
}

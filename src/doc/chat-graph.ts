/**
 * 對話整理（對話搬家第 2 批）：把一段對話交給「文件轉知識網」的流程分析，再組成要加進分頁的內容（規格 §2.4、§2.7）。
 * - 每則訊息是一個單位，位置是第幾則（loc_kind = message）
 * - 一個總覽節點（type = document），用附件連到這段對話（來源 kind = chat）
 * - 概念依在對話中第一次出現的順序串成路徑：總覽 → 概念 1 → 概念 2 …（關係 type = next）
 * - AI 找出的概念關聯照常建成 related；同一對已經有 next 的不重複建
 * - 對話節點（type = chat，§2.7）：已經有的話總覽連過去；chatNode 是 "new" 時在總覽下方建一個（同一個來源）
 * seq 由加進圖的那一端依編號前綴分配。
 */
import { PALETTE } from "../canvas/colors";
import type { Attachment, Citation, ChatMessage, Node, Relation, Source } from "../data/types";
import type { Analysis } from "./pipeline";
import type { Unit } from "./read";
import { pt } from "../ai/prompts";
import { t as tr } from "../i18n";

/** 路徑的關係類型（規格 §2.7） */
export const NEXT = "next";
const OVERVIEW_COLOR = "#b06bff";

/** 要加進分頁的內容（節點的 seq 還沒分配） */
export interface NewContent {
  nodes: Node[];
  relations: Relation[];
  sources: Source[];
  attachments: Attachment[];
  citations: Citation[];
}

/** 一則訊息 → 一個單位，前面標出是誰說的 */
export function chatUnits(msgs: Pick<ChatMessage, "seq" | "role" | "content">[]): Unit[] {
  return msgs
    .filter((m) => m.content.trim())
    .map((m) => ({ loc_kind: "message" as const, n: m.seq, text: `${pt(m.role === "user" ? "doc.chat.user" : "doc.chat.ai")}：${m.content.trim()}` }));
}

/**
 * 這段對話最多整理成幾個概念：依字數（約每 80 字一個），最少 6、最多 max。
 * 對話的資訊密度比文件高，短短幾則就有好幾個專有名詞，所以比文件分析給得多。
 */
export function chatMaxNodes(msgs: Pick<ChatMessage, "content">[], max: number): number {
  const chars = msgs.reduce((a, m) => a + m.content.length, 0);
  return Math.max(Math.min(6, max), Math.min(max, Math.round(chars / 80)));
}

/** 概念第一次出現在第幾則訊息（沒有訊息位置時排最後） */
const firstMsg = (c: Analysis["concepts"][number]) =>
  Math.min(...c.locs.filter((l) => l.loc_kind === "message" && l.loc_start != null).map((l) => l.loc_start!), Infinity);

export interface ChatGraphOptions {
  tabId: string;
  chat: { id: string; title: string };
  /** 這段對話已經有的來源（重新整理時沿用） */
  source?: Source;
  model: string;
  now: number;
  newId: () => string;
  /** 總覽節點的位置 */
  center: { x: number; y: number };
  /** 這段對話的對話節點：已經有的節點 id、"new" 建一個新的、不給就不處理 */
  chatNode?: string | "new" | null;
}

export interface ChatGraph {
  content: NewContent;
  overviewId: string;
  /** 路徑：總覽 → 概念 1 → … */
  path: string[];
}

export function buildChatGraph(a: Analysis, o: ChatGraphOptions): ChatGraph {
  const ai = { created_by: "ai", ai_model: o.model, confidence: null, created_at: o.now, updated_at: o.now };
  const source: Source = o.source ?? {
    id: o.newId(),
    tab_id: o.tabId,
    kind: "chat",
    uri: o.chat.id,
    storage: "external",
    stored_name: null,
    title: o.chat.title,
    mime: null,
    size: null,
    sha256: null,
    page_count: null,
    created_at: o.now,
    updated_at: o.now,
  };

  let body = a.summary || tr("doc.noSummary");
  if (a.warns.length) body += `\n\n${tr("doc.warnNote", { list: a.warns.join(tr("qa.check.sep")) })}`;
  const overview: Node = {
    id: o.newId(),
    tab_id: o.tabId,
    seq: 0,
    type: "document",
    title: (a.title || o.chat.title).slice(0, 40),
    body,
    color: OVERVIEW_COLOR,
    x: Math.round(o.center.x),
    y: Math.round(o.center.y),
    pinned: true,
    ...ai,
  };

  // 依第一次出現的順序排，圍成一圈（從正上方順時針），路徑就沿著圓走。
  // 概念也固定住：一個分頁裡常有好幾段對話，不固定的話都會被拉到分頁中心混在一起
  const order = a.concepts.map((c, i) => ({ c, i, first: firstMsg(c) })).sort((x, y) => x.first - y.first || x.c.order - y.c.order);
  const n = order.length;
  const R = Math.max(220, n * 26);
  const secs = [...new Set(a.concepts.map((c) => c.sec))].sort((x, y) => x - y);
  const byIndex = new Map<number, Node>();
  const nodes: Node[] = [overview];
  order.forEach(({ c, i }, j) => {
    const ang = -Math.PI / 2 + (j * Math.PI * 2) / Math.max(n, 1);
    const node: Node = {
      id: o.newId(),
      tab_id: o.tabId,
      seq: 0,
      type: "note",
      title: c.title.slice(0, 40),
      body: c.summary,
      color: PALETTE[secs.indexOf(c.sec) % PALETTE.length],
      x: Math.round(o.center.x + Math.cos(ang) * R),
      y: Math.round(o.center.y + Math.sin(ang) * R * 0.8),
      pinned: true,
      ...ai,
      created_at: o.now + j + 1,
      updated_at: o.now + j + 1,
    };
    byIndex.set(i, node);
    nodes.push(node);
  });

  const relations: Relation[] = [];
  const linked = new Set<string>();
  const key = (x: string, y: string) => (x < y ? `${x}|${y}` : `${y}|${x}`);
  const path = [overview.id, ...order.map(({ i }) => byIndex.get(i)!.id)];
  for (let j = 1; j < path.length; j++) {
    const f = order[j - 1].first;
    relations.push({ id: o.newId(), tab_id: o.tabId, from_id: path[j - 1], to_id: path[j], type: NEXT, note: Number.isFinite(f) ? `#${f}` : "", ...ai });
    linked.add(key(path[j - 1], path[j]));
  }
  for (const l of a.links) {
    const x = byIndex.get(l.a);
    const y = byIndex.get(l.b);
    if (!x || !y || linked.has(key(x.id, y.id))) continue;
    linked.add(key(x.id, y.id));
    const [from, to] = x.id < y.id ? [x, y] : [y, x];
    relations.push({ id: o.newId(), tab_id: o.tabId, from_id: from.id, to_id: to.id, type: "related", note: l.reason, ...ai });
  }

  // 對話節點：放在總覽正下方（概念圍成的圈裡面），總覽連到它
  const attachments: Attachment[] = [];
  let chatNodeId = o.chatNode && o.chatNode !== "new" ? o.chatNode : null;
  if (o.chatNode === "new") {
    const human = { created_by: "human", ai_model: null, confidence: null, created_at: o.now, updated_at: o.now };
    const cn: Node = { id: o.newId(), tab_id: o.tabId, seq: 0, type: "chat", title: o.chat.title.slice(0, 80), body: "", color: null, x: Math.round(o.center.x), y: Math.round(o.center.y + R * 0.45), pinned: true, ...human };
    nodes.push(cn);
    chatNodeId = cn.id;
    attachments.push({ id: o.newId(), node_id: cn.id, source_id: source.id, label: "", position: 0, loc_kind: "none", loc_start: null, loc_end: null, loc_anchor: null, created_at: o.now, updated_at: o.now });
  }
  if (chatNodeId) relations.push({ id: o.newId(), tab_id: o.tabId, from_id: overview.id, to_id: chatNodeId, type: "related", note: "", ...ai });

  const citations: Citation[] = [];
  for (const [i, node] of byIndex) {
    for (const loc of a.concepts[i].locs) {
      if (loc.loc_kind !== "message") continue;
      citations.push({
        id: o.newId(),
        target_kind: "node",
        target_id: node.id,
        source_id: source.id,
        loc_kind: "message",
        loc_start: loc.loc_start,
        loc_end: loc.loc_end,
        loc_anchor: null,
        quote: loc.quote ?? "",
        ...ai,
      });
    }
  }
  attachments.unshift({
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
  });
  return {
    content: { nodes, relations, sources: o.source ? [] : [source], attachments, citations },
    overviewId: overview.id,
    path,
  };
}

/**
 * 沿著 next 關係從總覽節點走出路徑（選取總覽節點時亮出來用）。
 * 回傳節點 id 與每一步的說明（第幾則訊息）；不是對話總覽時回傳 null。
 */
export function chatPathFrom(start: string, relations: Pick<Relation, "from_id" | "to_id" | "type" | "note">[]): { path: string[]; notes: string[] } | null {
  const path = [start];
  const notes = [""];
  const seen = new Set(path);
  for (;;) {
    const r = relations.find((x) => x.type === NEXT && x.from_id === path[path.length - 1] && !seen.has(x.to_id));
    if (!r) break;
    path.push(r.to_id);
    notes.push(r.note);
    seen.add(r.to_id);
  }
  return path.length > 1 ? { path, notes } : null;
}

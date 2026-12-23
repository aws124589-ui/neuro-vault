/**
 * 檔案管理器的清單資料：把跨分頁的節點、對話、附件來源換成同一種列，分類、篩選、排序（不碰畫面，方便測試）。
 * 分類用清單登記：新增一種分類只要在 CATS 加一筆。
 */
import { nodeLabel } from "../core/node-label";
import { CHAT_NODE, CODE_NODE, FILE_NODE, type LibSource, type Library } from "../data/types";

export type LibKind = "node" | "chat" | "source";
export type CatId = "all" | "note" | "file" | "code" | "chat" | "source";

export interface LibRow {
  /** kind:id，勾選用 */
  key: string;
  kind: LibKind;
  id: string;
  tabId: string;
  tabName: string;
  /** 分頁在分頁列的順序 */
  tabPos: number;
  title: string;
  /** 節點編號（N-01、C-01、D-01）；對話與附件沒有 */
  label: string | null;
  cat: Exclude<CatId, "all">;
  /** 節點類型、對話來源（chatgpt…）或來源種類（file、url） */
  sub: string;
  /** 附件的路徑或網址 */
  uri: string | null;
  /** 排序與顯示用的數量：節點是內文字數、對話是訊息數、附件是檔案的位元組數（不是檔案時 -1） */
  size: number;
  /** 附件：有幾個附件用到它 */
  uses: number;
  /** 附件的檔案在磁碟上的狀態（見 LibSource.disk） */
  disk: LibSource["disk"];
  created: number;
  /** 附件沒有修改時間，用建立時間 */
  edited: number;
  /** 附件：用到它的第一個節點 */
  nodeId: string | null;
}

export interface Cat {
  id: CatId;
  icon: string;
  /** i18n key */
  label: string;
}

export const CATS: readonly Cat[] = [
  { id: "all", icon: "▦", label: "lib.c.all" },
  { id: "note", icon: "📝", label: "lib.c.note" },
  { id: "file", icon: "📄", label: "lib.c.file" },
  { id: "code", icon: "⟨⟩", label: "lib.c.code" },
  { id: "chat", icon: "💬", label: "lib.c.chat" },
  { id: "source", icon: "📎", label: "lib.c.source" },
];

const nodeCat = (type: string): LibRow["cat"] => (type === FILE_NODE ? "file" : type === CODE_NODE ? "code" : "note");

/**
 * 合併成列。對話節點（type = chat）不另外列：它只是指向對話紀錄，對話在「對話」分類列。
 * tabs 是看得到的分頁（照分頁列的順序）；不在裡面的資料略過。
 */
export function buildLibRows(lib: Library, tabs: { id: string; name: string }[]): LibRow[] {
  const pos = new Map(tabs.map((t, i) => [t.id, i]));
  const name = new Map(tabs.map((t) => [t.id, t.name]));
  const rows: LibRow[] = [];
  const base = (tabId: string) => ({ tabId, tabName: name.get(tabId) ?? "", tabPos: pos.get(tabId) ?? 0 });
  for (const n of lib.nodes) {
    if (!pos.has(n.tab_id) || n.type === CHAT_NODE) continue;
    rows.push({
      key: `node:${n.id}`,
      kind: "node",
      id: n.id,
      ...base(n.tab_id),
      title: n.title,
      label: nodeLabel(n),
      cat: nodeCat(n.type),
      sub: n.type,
      uri: null,
      size: n.chars,
      uses: 0,
      disk: "",
      created: n.created_at,
      edited: n.updated_at,
      nodeId: n.id,
    });
  }
  for (const c of lib.chats) {
    if (!pos.has(c.tab_id)) continue;
    rows.push({ key: `chat:${c.id}`, kind: "chat", id: c.id, ...base(c.tab_id), title: c.title, label: null, cat: "chat", sub: c.origin, uri: null, size: c.messages, uses: 0, disk: "", created: c.created_at, edited: c.updated_at, nodeId: null });
  }
  for (const s of lib.sources) {
    if (!pos.has(s.tab_id)) continue;
    rows.push({ key: `source:${s.id}`, kind: "source", id: s.id, ...base(s.tab_id), title: s.title, label: null, cat: "source", sub: s.kind, uri: s.uri, size: s.file_size ?? -1, uses: s.uses, disk: s.disk, created: s.created_at, edited: s.created_at, nodeId: s.node_id });
  }
  return rows;
}

/** 每個分類有幾筆 */
export function catCounts(rows: LibRow[]): Record<CatId, number> {
  const out = Object.fromEntries(CATS.map((c) => [c.id, 0])) as Record<CatId, number>;
  for (const r of rows) {
    out.all++;
    out[r.cat]++;
  }
  return out;
}

/** 依分類、分頁（空字串＝全部）與文字篩選；文字比對標題、編號、路徑與分頁名稱。missing：只留找不到檔案的附件 */
export function filterLibRows(rows: LibRow[], cat: CatId, tabId: string, q: string, missing = false): LibRow[] {
  const s = q.trim().toLowerCase();
  return rows.filter(
    (r) =>
      (!missing || r.disk === "missing") &&
      (cat === "all" || r.cat === cat) &&
      (!tabId || r.tabId === tabId) &&
      (!s || [r.title, r.label ?? "", r.uri ?? "", r.tabName].some((v) => v.toLowerCase().includes(s))),
  );
}

export type LibSort = "name" | "tab" | "size" | "created" | "edited";

const collator = new Intl.Collator("zh-Hant-TW", { numeric: true, sensitivity: "base" });
/** 英數開頭的名稱排在中文前面（和索引清單一致） */
const latinFirst = (s: string) => (/^[ -~０-ｚ]/.test(s) ? 0 : 1);
const byName = (a: string, b: string) => latinFirst(a) - latinFirst(b) || collator.compare(a, b);

/** 排序：名稱、分頁預設由小到大，數量與日期預設由大到小（新的在前）；dir = -1 反過來 */
export function sortLibRows(rows: LibRow[], k: LibSort, dir: 1 | -1): LibRow[] {
  const asc = k === "name" || k === "tab";
  const cmp = (a: LibRow, b: LibRow): number => {
    if (k === "name") return byName(a.title, b.title);
    if (k === "tab") return a.tabPos - b.tabPos || byName(a.title, b.title);
    return a[k] - b[k];
  };
  return [...rows].sort((a, b) => (asc ? cmp(a, b) : -cmp(a, b)) * dir || b.edited - a.edited || a.key.localeCompare(b.key));
}

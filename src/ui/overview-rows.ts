/** 總覽清單的資料處理：篩選、排序、複製成文字。 */
import { t as tr } from "../i18n";

export interface OverviewRow {
  id: string;
  seq: number;
  label: string;
  title: string;
  body: string;
  /** 畫面用的顏色（已依主題調整） */
  color: string;
  /** 節點真正的顏色（沒指定時是預設色盤的顏色），條件篩選用 */
  hue: string;
  deg: number;
  pinned: boolean;
  active: boolean;
  byAi: boolean;
  /** 節點類型（note、document、code、file…） */
  type: string;
  createdAt: number;
  updatedAt: number;
  links: { id: string; label: string; title: string }[];
  /** 出處數 */
  cites: number;
}

export type OverviewSort = "deg" | "id" | "az" | "len";

const collator = new Intl.Collator("zh-Hant-TW", { numeric: true, sensitivity: "base" });
/** 英數開頭的標題排在中文前面（和側面板索引相同） */
const latinFirst = (s: string) => (/^[\x20-\x7E０-ｚ]/.test(s) ? 0 : 1);

/** 內文少於幾個字算「簡短」 */
export const SHORT_BODY = 80;

/**
 * AI 自動長出來、內文只有一句簡短描述的節點（邊答邊建圖、邊聊邊建圖、對話與文件整理的概念…）：
 * 總覽標「內文簡短」，可以用「一鍵補齊內文」補成完整的內文。程式碼與文件節點不算。
 */
export const isShortAi = (r: Pick<OverviewRow, "byAi" | "type" | "body">) =>
  r.byAi && r.type !== "code" && r.type !== "file" && r.type !== "chat" && r.body.trim().length < SHORT_BODY;

/** 依標題、內文、編號篩選（空白分隔的每個詞都要出現，不分大小寫） */
export function filterRows(rows: OverviewRow[], q: string): OverviewRow[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return rows;
  return rows.filter((r) => {
    const hay = `${r.label}\n${r.title}\n${r.body}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** 是否／否／不限 */
export type Tri = "" | "yes" | "no";

/** 條件篩選（畫布上的「篩選」，src/ui/filter-box.ts）：每一項都要符合；空字串、null 表示不限 */
export interface OverviewCond {
  /** 關鍵字：標題、內文、編號（同 filterRows） */
  q: string;
  /** 編號前綴的種類：筆記（N）、程式碼（C）、文件（D）、對話（T） */
  kind: "" | NodeKind;
  /** 編號的數字範圍（N-100～N-199 填 100、199；各種前綴各自編號，搭配類型使用） */
  seqMin: number | null;
  seqMax: number | null;
  by: "" | "human" | "ai";
  hue: string;
  degMin: number | null;
  degMax: number | null;
  lenMin: number | null;
  lenMax: number | null;
  /** 建立時間的範圍（毫秒，含頭尾） */
  from: number | null;
  to: number | null;
  pinned: Tri;
  cites: Tri;
  active: Tri;
}

export type NodeKind = "note" | "code" | "file" | "chat";

export const NO_COND: OverviewCond = { q: "", kind: "", seqMin: null, seqMax: null, by: "", hue: "", degMin: null, degMax: null, lenMin: null, lenMax: null, from: null, to: null, pinned: "", cites: "", active: "" };

export const kindOf = (type: string): NodeKind => (type === "code" || type === "file" || type === "chat" ? type : "note");

export const condOn = (c: OverviewCond) => (Object.keys(NO_COND) as (keyof OverviewCond)[]).some((k) => c[k] !== NO_COND[k]);

const tri = (want: Tri, v: boolean) => !want || (want === "yes") === v;

/** 依條件篩選 */
export function matchCond(rows: OverviewRow[], c: OverviewCond): OverviewRow[] {
  if (!condOn(c)) return rows;
  return filterRows(rows, c.q).filter(
    (r) =>
      (!c.kind || kindOf(r.type) === c.kind) &&
      (c.seqMin == null || r.seq >= c.seqMin) &&
      (c.seqMax == null || r.seq <= c.seqMax) &&
      (!c.by || (c.by === "ai") === r.byAi) &&
      (!c.hue || r.hue === c.hue) &&
      (c.degMin == null || r.deg >= c.degMin) &&
      (c.degMax == null || r.deg <= c.degMax) &&
      (c.lenMin == null || r.body.trim().length >= c.lenMin) &&
      (c.lenMax == null || r.body.trim().length <= c.lenMax) &&
      (c.from == null || r.createdAt >= c.from) &&
      (c.to == null || r.createdAt <= c.to) &&
      tri(c.pinned, r.pinned) &&
      tri(c.cites, r.cites > 0) &&
      tri(c.active, r.active),
  );
}

/** 排序；dir 1 是預設方向（連結數、字數由多到少，其餘由小到大），-1 反過來 */
export function sortRows(rows: OverviewRow[], key: OverviewSort, dir: 1 | -1): OverviewRow[] {
  const list = rows.slice();
  const cmp: Record<OverviewSort, (a: OverviewRow, b: OverviewRow) => number> = {
    deg: (a, b) => b.deg - a.deg,
    // 建立順序：各種編號各自從 1 開始，所以看建立時間
    id: (a, b) => a.createdAt - b.createdAt || a.seq - b.seq,
    az: (a, b) => {
      const ta = a.title.trim();
      const tb = b.title.trim();
      if (!ta !== !tb) return ta ? -1 : 1;
      return latinFirst(ta) - latinFirst(tb) || collator.compare(ta, tb);
    },
    len: (a, b) => b.body.length - a.body.length,
  };
  return list.sort((a, b) => dir * cmp[key](a, b) || a.seq - b.seq);
}

/** 多個節點複製成一段文字：每個節點一段，標題加上編號 */
export function rowsToText(rows: OverviewRow[]): string {
  return rows.map((r) => `【${r.label} ${r.title || tr("common.untitled")}】${r.body.trim() ? `\n${r.body.trim()}` : ""}`).join("\n\n");
}

/** 收合時顯示的一行摘要 */
export function preview(body: string, max = 60): string {
  const s = body.replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max) + "…" : s;
}

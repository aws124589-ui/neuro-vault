/**
 * AI 排版的設定（記在設定裡，下次打開時沿用）。
 */
import { ARRANGES, type Arrange, type Inner } from "./cluster-layout";

export interface LayoutPrefs {
  /** ai：AI 依內容分群；none：不分群，只排列節點（不用 AI、不改顏色） */
  source: "ai" | "none";
  /** AI 分群的依據：read＝AI 讀標題與內文；vector＝嵌入向量相似（個人知識庫的嵌入模型），AI 只取群名 */
  by: "read" | "vector";
  /** 分幾群；0 表示交給 AI 決定 */
  groups: number;
  /** 節點改成群的顏色 */
  nodeColor: boolean;
  /** 區塊背景上群的顏色 */
  bg: boolean;
  /** 群怎麼擺；keep：位置不動（只上色，只用在 AI 分群）；tree：樹狀展開（只用在不分群） */
  arrange: Arrange | "keep" | "tree";
  /** 群內怎麼擺（不分群時由排列方式決定） */
  inner: Extract<Inner, "grid" | "hub" | "tree">;
}

export const DEFAULT_LAYOUT: LayoutPrefs = { source: "ai", by: "read", groups: 0, nodeColor: true, bg: true, arrange: "center", inner: "hub" };

/** 指定分群數的範圍 */
export const MIN_SET_GROUPS = 2;
export const MAX_SET_GROUPS = 12;

export function sanitizeLayout(raw: unknown): LayoutPrefs {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_LAYOUT;
  const g = r.groups as number;
  return {
    source: r.source === "none" ? "none" : "ai",
    by: r.by === "vector" ? "vector" : "read",
    groups: Number.isInteger(g) && (g === 0 || (g >= MIN_SET_GROUPS && g <= MAX_SET_GROUPS)) ? g : d.groups,
    nodeColor: typeof r.nodeColor === "boolean" ? r.nodeColor : d.nodeColor,
    bg: typeof r.bg === "boolean" ? r.bg : d.bg,
    arrange: r.arrange === "keep" || r.arrange === "tree" || ARRANGES.includes(r.arrange as Arrange) ? (r.arrange as LayoutPrefs["arrange"]) : d.arrange,
    inner: r.inner === "grid" || r.inner === "hub" || r.inner === "tree" ? r.inner : d.inner,
  };
}

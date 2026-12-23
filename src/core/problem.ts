import type { Key } from "../i18n";

/**
 * 問題解決（規格 §2.2、§2.7）：問題、原因、解法三種節點的狀態，三種有方向的關係。
 * 清單驅動：新增一種狀態或長出去的方式，只要在下面的清單加一筆（介面文字的 key 跟著加）。
 */

export const QUESTION = "question";
export const CAUSE = "cause";
export const SOLUTION = "solution";

/** 有狀態的類型 → 可以切換的狀態（null 是預設，排第一）；和 Rust 的 nodes.rs STATUSES 同步 */
export const STATUSES: Readonly<Record<string, readonly (string | null)[]>> = {
  [QUESTION]: [null, "doing", "solved", "dropped"],
  [SOLUTION]: [null, "adopted", "failed"],
};

/** 狀態；不認得的值當成預設（規格原則 6：資料原樣保留，介面略過） */
export function statusOf(n: { type: string; status?: string | null }): string | null {
  const s = n.status ?? null;
  return STATUSES[n.type]?.includes(s) ? s : null;
}

/** 狀態的介面文字 key，例如 status.question.solved；預設狀態是 status.question.null */
export const statusKey = (type: string, s: string | null) => `status.${type}.${s ?? "null"}` as Key;

/** 畫面上變淡：放棄的問題、試過無效的解法 */
export function isFaded(n: { type: string; status?: string | null }): boolean {
  const s = statusOf(n);
  return (n.type === QUESTION && s === "dropped") || (n.type === SOLUTION && s === "failed");
}

/** 名稱畫刪除線：試過無效的解法 */
export const isStruck = (n: { type: string; status?: string | null }) => n.type === SOLUTION && statusOf(n) === "failed";

/** 節點中央的符號（一般圓形節點沒有符號時回傳 null） */
export function glyphOf(n: { type: string; status?: string | null }): string | null {
  const s = statusOf(n);
  if (n.type === QUESTION) return s === "solved" ? "✓" : s === "dropped" ? "✕" : s === "doing" ? "…" : "?";
  if (n.type === CAUSE) return "!";
  if (n.type === SOLUTION) return s === "adopted" ? "★" : s === "failed" ? "✕" : "➜";
  return null;
}

/** 有方向的關係類型（和資料庫 types.directed 一致）：畫面上畫箭頭 */
export const DIRECTED: ReadonlySet<string> = new Set(["next", "cause_of", "solves", "sub_of"]);

/** 可以在連線右鍵選單裡改成的關係類型（順序就是選單的順序） */
export const RELATION_KINDS = ["related", "cause_of", "solves", "sub_of"] as const;
/** 關係類型的名稱 key，例如 rel.cause_of */
export const relKey = (kind: string) => `rel.${kind}` as Key;

/** 從某個節點長出去：新節點的類型、關係類型（新節點 → 原節點）、選單文字的 key */
export interface Grow {
  type: string;
  rel: string;
  label: Key;
}

/** 依原節點的類型，右鍵「從此處新增」多出來的選項 */
export const GROWS: Readonly<Record<string, readonly Grow[]>> = {
  [QUESTION]: [
    { type: QUESTION, rel: "sub_of", label: "grow.sub" },
    { type: CAUSE, rel: "cause_of", label: "grow.cause" },
    { type: SOLUTION, rel: "solves", label: "grow.solution" },
  ],
  [CAUSE]: [
    { type: CAUSE, rel: "cause_of", label: "grow.deeper" },
    { type: SOLUTION, rel: "solves", label: "grow.solution" },
  ],
};

/**
 * 把一條關係改成 kind 時，哪一端當起點：
 * 原因 → 問題、解法 → 問題，依兩端的類型判斷；判斷不出來時沿用目前的方向。
 */
export function retypeFrom(kind: string, from: { id: string; type: string }, to: { id: string; type: string }): string {
  const want = kind === "cause_of" ? CAUSE : kind === "solves" ? SOLUTION : null;
  if (want && to.type === want && from.type !== want) return to.id;
  return from.id;
}

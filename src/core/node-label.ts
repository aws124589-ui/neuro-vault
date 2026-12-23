/**
 * 節點編號（規格 §2.2）：每種編號各自從 01 開始，例如一般筆記 N-01、程式碼節點 C-01、文件節點 D-01、對話節點 T-01、問題 Q-01。
 * 清單驅動：新增一種編號只要在 PREFIXES 加一筆（Rust 的 store/nodes.rs 的 SEQ_GROUPS 也要同步）。
 * 編號只用來顯示和讓 AI 引用，不能拿來當參照。
 */

/** 有自己編號的節點類型 → 前綴；其他類型（筆記、文件總覽…）都用 N */
export const PREFIXES: Readonly<Record<string, string>> = { code: "C", file: "D", chat: "T", question: "Q" };
export const DEFAULT_PREFIX = "N";

export const prefixOf = (type: string) => PREFIXES[type] ?? DEFAULT_PREFIX;
const LETTERS = [DEFAULT_PREFIX, ...new Set(Object.values(PREFIXES))].join("");

const pad2 = (n: number) => String(n).padStart(2, "0");

/** 節點的編號，例如 N-05、C-01 */
export const nodeLabel = (n: { type: string; seq: number }) => `${prefixOf(n.type)}-${pad2(n.seq)}`;

/** 前綴字母＋數字 → 標準寫法（n5 → N-05） */
export const labelOf = (letter: string, digits: string) => `${letter.toUpperCase()}-${pad2(parseInt(digits, 10))}`;

/** 文字中的編號（前面不能緊接英文字母，避免把 COVID-19 當成 D-19）；每次呼叫給新的 RegExp */
export const labelRe = () => new RegExp(`(?<![A-Za-z])([${LETTERS}])-?(\\d+)`, "gi");
/** 回答中的引用 [N-05] */
export const citeRe = () => new RegExp(`\\[([${LETTERS}])-?(\\d+)\\]`, "gi");
/** 寫在一起的引用 [N-09, C-02] */
export const multiCiteRe = () => new RegExp(`\\[\\s*[${LETTERS}]-?\\d+(?:\\s*[,，、;；]\\s*[${LETTERS}]-?\\d+)+\\s*\\]`, "gi");

/**
 * 模型寫的編號 → 標準寫法。容許 N-5、N05、[C-01]；只有數字時當成一般筆記（舊版只有 N）。
 * 不是編號時回傳 null。
 */
export function toLabel(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  const m = new RegExp(`^\\[?([${LETTERS}])-?(\\d+)\\]?$`, "i").exec(s);
  if (m) return labelOf(m[1], m[2]);
  const d = /^\[?(\d+)\]?$/.exec(s);
  return d ? labelOf(DEFAULT_PREFIX, d[1]) : null;
}

/** 編號 → 節點 id */
export const labelIndex = (nodes: { id: string; type: string; seq: number }[]) => new Map(nodes.map((n) => [nodeLabel(n), n.id]));

/** 文字中提到的節點（依出現順序、去重）；cites：只認方括號的引用 */
export function idsIn(text: string, index: Map<string, string>, cites = true): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(cites ? citeRe() : labelRe())) {
    const id = index.get(labelOf(m[1], m[2]));
    if (id) out.add(id);
  }
  return [...out];
}

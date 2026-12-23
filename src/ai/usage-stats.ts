/**
 * AI 用量統計的計算（資料由後端記在 usage.json，見 src-tauri/src/usage.rs）。
 * 每天 → 模型 → 功能 → [次數, 輸入 token, 輸出 token, 用字數估計的次數]。
 * 每個模型另外記來源 src（ollama、local:主機:埠、online:主機；2026-10-03 之前的紀錄沒有，只知道是不是本機）。
 */

export interface UsageFile {
  days: Record<string, Record<string, UsageEntry>>;
}

export interface UsageEntry {
  local?: boolean;
  src?: string;
  /** 同名模型從第二個來源呼叫時，鍵是「模型#來源」，這裡記模型名稱 */
  model?: string;
  f?: Record<string, number[]>;
}

export interface UsageRow {
  calls: number;
  prompt: number;
  completion: number;
  /** 其中有幾次是服務沒回報、用字數估計的 */
  est: number;
}

export interface UsageSummary {
  total: UsageRow;
  /** 依日期排好、沒有用量的日子補 0（只在有起始日時補） */
  byDay: (UsageRow & { day: string })[];
  byModel: (UsageRow & { model: string; local: boolean; src: string })[];
  /** 各來源的用量（不受來源篩選影響，用來畫篩選按鈕） */
  bySource: (UsageRow & { src: string })[];
  byFeature: (UsageRow & { feature: string })[];
}

const zero = (): UsageRow => ({ calls: 0, prompt: 0, completion: 0, est: 0 });
const add = (r: UsageRow, a: number[]) => {
  r.calls += a[0] ?? 0;
  r.prompt += a[1] ?? 0;
  r.completion += a[2] ?? 0;
  r.est += a[3] ?? 0;
};
export const tokensOf = (r: UsageRow) => r.prompt + r.completion;

/** 本地日期 YYYY-MM-DD */
export function dayKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** 往前 n 天的日期（n = 0 是今天） */
export function daysAgo(n: number, from: Date = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() - n);
  return dayKey(d);
}

/** 紀錄的來源；舊紀錄沒有 src 時只分本機／線上 */
export const srcOf = (m: UsageEntry) => m.src ?? (m.local ? "local:?" : "online:?");

/** 來源屬於哪一類服務（設定頁的哪一區）：Ollama、LM Studio（2026-10-09 以前的紀錄，本機的 OpenAI 相容服務都算這裡）、線上服務 */
export type SrcKind = "ollama" | "lmstudio" | "online";
export const kindOf = (src: string): SrcKind => (src === "ollama" || src.startsWith("ollama:") ? "ollama" : src.startsWith("local:") ? "lmstudio" : "online");

/** 篩選：null 是全部；「kind:online」這種是整類服務；其他是單一來源 */
export const srcMatch = (filter: string | null, src: string) => !filter || (filter.startsWith("kind:") ? kindOf(src) === filter.slice(5) : src === filter);

/** 統計 from（含）到 to（含）之間的用量；from 為 null 表示全部；src：只算這個來源或這類服務（見 srcMatch） */
export function summarize(file: UsageFile, from: string | null, to: string = dayKey(), src: string | null = null): UsageSummary {
  const total = zero();
  const days = new Map<string, UsageRow>();
  const models = new Map<string, UsageRow & { model: string; local: boolean; src: string }>();
  const feats = new Map<string, UsageRow & { feature: string }>();
  const srcs = new Map<string, UsageRow & { src: string }>();
  for (const [day, ms] of Object.entries(file.days ?? {})) {
    if ((from && day < from) || day > to) continue;
    const dr = days.get(day) ?? zero();
    days.set(day, dr);
    for (const [key, m] of Object.entries(ms ?? {})) {
      const s = srcOf(m ?? {});
      const sr = srcs.get(s) ?? { ...zero(), src: s };
      srcs.set(s, sr);
      for (const a of Object.values(m?.f ?? {})) if (Array.isArray(a)) add(sr, a);
      if (!srcMatch(src, s)) continue;
      // 依「來源＋模型」分列：同一個模型的舊紀錄（沒有來源）和新紀錄分開，和來源的加總一致
      const mk = `${s}|${m.model ?? key}`;
      const mr = models.get(mk) ?? { ...zero(), model: m.model ?? key, local: !!m.local, src: s };
      models.set(mk, mr);
      for (const [feature, a] of Object.entries(m.f ?? {})) {
        if (!Array.isArray(a)) continue;
        add(total, a);
        add(dr, a);
        add(mr, a);
        const fr = feats.get(feature) ?? { ...zero(), feature };
        feats.set(feature, fr);
        add(fr, a);
      }
    }
  }
  // 有起始日時把中間沒用到的日子補 0，長條圖才看得出空白
  if (from) {
    for (let d = new Date(`${from}T00:00:00`); dayKey(d) <= to; d.setDate(d.getDate() + 1)) if (!days.has(dayKey(d))) days.set(dayKey(d), zero());
  }
  const byTokens = <T extends UsageRow>(a: T, b: T) => tokensOf(b) - tokensOf(a) || b.calls - a.calls;
  return {
    total,
    byDay: [...days].map(([day, r]) => ({ day, ...r })).sort((a, b) => (a.day < b.day ? -1 : 1)),
    byModel: [...models.values()].filter((m) => m.calls).sort(byTokens),
    byFeature: [...feats.values()].filter((f) => f.calls).sort(byTokens),
    bySource: [...srcs.values()].filter((x) => x.calls).sort(byTokens),
  };
}

/** 12345 → 12.3K；1234567 → 1.23M */
export function fmtTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1e6) return `${(n / 1000).toFixed(n < 1e4 ? 2 : 1).replace(/\.?0+$/, "")}K`;
  return `${(n / 1e6).toFixed(n < 1e7 ? 2 : 1).replace(/\.?0+$/, "")}M`;
}

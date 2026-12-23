/**
 * 節點等級：連結數在同一頁有連結的節點裡的分位，預設前 5%、前 15%、前 25%（標成 TOP5%、TOP15%、TOP25%）。
 * 分位可以在設定的「外觀」自訂，最多 3 層（setTierCuts）；最前面的一層是等級 3（最大最亮）。
 * 等級是推算值，不儲存（docs/data-format.md §0-1）。
 */
export interface TierDef {
  /** 節點半徑 */
  r: number;
  color: string | null;
}

export const TIERS: TierDef[] = [
  { r: 10, color: null },
  { r: 12.5, color: "#00ff9d" },
  { r: 15, color: "#00e5ff" },
  { r: 18, color: "#ffc14d" },
];

/** 預設的分位：前 5%、前 15%、前 25% */
export const DEFAULT_TIER_CUTS = [5, 15, 25];
/** 最多幾層 */
export const MAX_TIERS = 3;

let cuts = DEFAULT_TIER_CUTS;

/** 驗證分位：1～3 個由小到大、不重複的 1～100 整數；不合法時用預設 */
export function sanitizeTierCuts(raw: unknown): number[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_TIERS) return DEFAULT_TIER_CUTS;
  const ok = raw.every((n, i) => Number.isSafeInteger(n) && n > 0 && n <= 100 && (i === 0 || n > raw[i - 1]));
  return ok ? (raw as number[]) : DEFAULT_TIER_CUTS;
}

/** 設定改了分位時呼叫（之後算等級都照新的分位） */
export function setTierCuts(c: number[]): void {
  cuts = sanitizeTierCuts(c);
}

/** 等級的名稱：等級 3 是第一層（TOP5%）、2 是第二層… */
export function tierName(tier: number): string {
  const c = cuts[MAX_TIERS - tier];
  return tier > 0 && c ? `TOP${c}%` : "";
}

export interface TierInput {
  id: string;
}

/**
 * 回傳每個節點的連結數與等級。沒有連結的節點等級為 0，也不算進分位的總數。
 * 連結數相同的節點取平均排名（和 computeRings 一樣），所以一定同級；大家都一樣多時，沒有人特別突出。
 */
export function computeTiers(
  nodes: TierInput[],
  relations: { from_id: string; to_id: string }[],
): Map<string, { deg: number; tier: number }> {
  const deg = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  for (const r of relations) {
    if (deg.has(r.from_id)) deg.set(r.from_id, deg.get(r.from_id)! + 1);
    if (deg.has(r.to_id)) deg.set(r.to_id, deg.get(r.to_id)! + 1);
  }
  const ranked = nodes
    .filter((n) => deg.get(n.id)! > 0)
    .sort((a, b) => deg.get(b.id)! - deg.get(a.id)!);
  const out = new Map(nodes.map((n) => [n.id, { deg: deg.get(n.id)!, tier: 0 }]));
  for (let i = 0; i < ranked.length; ) {
    const d = deg.get(ranked[i].id)!;
    let j = i;
    while (j + 1 < ranked.length && deg.get(ranked[j + 1].id) === d) j++;
    const pct = ((i + j) / 2 / ranked.length) * 100;
    const k = cuts.findIndex((c) => pct < c);
    if (k >= 0) for (let m = i; m <= j; m++) out.get(ranked[m].id)!.tier = MAX_TIERS - k;
    i = j + 1;
  }
  return out;
}

/**
 * 圈層：0 = 最中心、1 = 最外圈。依連結數排名（連結數相同的排名取平均），沒有連結的節點放最外圈。
 * 物理排列會把節點拉往對應半徑的圓周上：連結最多的在中心，最少的在外圍。
 */
export function computeRings(degs: Map<string, number>): Map<string, number> {
  const ids = [...degs.keys()].filter((id) => degs.get(id)! > 0).sort((a, b) => degs.get(b)! - degs.get(a)!);
  const out = new Map<string, number>([...degs.keys()].map((id) => [id, 1]));
  const n = ids.length;
  for (let i = 0; i < n; ) {
    let j = i;
    while (j + 1 < n && degs.get(ids[j + 1]) === degs.get(ids[i])) j++;
    // 同分的一組取平均排名；乘上 0.9，把最外圈留給沒有連結的節點
    const p = n > 1 ? (i + j) / 2 / (n - 1) : 0;
    for (let k = i; k <= j; k++) out.set(ids[k], p * 0.9);
    i = j + 1;
  }
  return out;
}

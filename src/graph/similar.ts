/**
 * 向量連結：找出彼此最像的節點對（純計算、不呼叫 AI）。
 * 先替每個節點算出最像的前 TOP 個鄰居（neighbors，耗時的部分，可以分段讓畫面不卡），
 * 之後改「每個節點最多幾條」「相似門檻」只要重新挑（pickPairs），不用重算。
 */
import type { Vec } from "./kmeans";

/** 每個節點保留幾個最像的鄰居（「每個節點最多幾條」的上限） */
export const TOP = 10;

export interface Neighbor {
  j: number;
  s: number;
}

/**
 * 每個向量最像的前 top 個（相似度由高到低）。vecs 要先正規化。
 * onRow：每算完 chunk 列呼叫一次（可以 await，讓畫面更新、檢查停止）；回傳 false 表示中止。
 */
export async function neighbors(vecs: Vec[], top = TOP, onRow?: (done: number) => Promise<boolean> | boolean, chunk = 64): Promise<Neighbor[][] | null> {
  const n = vecs.length;
  const d = vecs[0]?.length ?? 0;
  // 攤平成一塊連續的記憶體，內層迴圈不用跨陣列取值（1024 維、幾千個節點時快好幾倍）
  const m = new Float32Array(n * d);
  vecs.forEach((v, i) => m.set(v, i * d));
  const out: Neighbor[][] = Array.from({ length: n }, () => []);
  /** 每個節點目前第 top 名的分數；比它低的直接略過 */
  const floor = new Float64Array(n).fill(-Infinity);
  const push = (i: number, j: number, s: number) => {
    const l = out[i];
    let k = l.length;
    while (k > 0 && l[k - 1].s < s) k--;
    l.splice(k, 0, { j, s });
    if (l.length > top) l.pop();
    if (l.length === top) floor[i] = l[top - 1].s;
  };
  for (let i = 0; i < n; i++) {
    const oi = i * d;
    for (let j = i + 1; j < n; j++) {
      const oj = j * d;
      let s = 0;
      for (let k = 0; k < d; k++) s += m[oi + k] * m[oj + k];
      if (s > floor[i]) push(i, j, s);
      if (s > floor[j]) push(j, i, s);
    }
    if (onRow && ((i + 1) % chunk === 0 || i === n - 1) && (await onRow(i + 1)) === false) return null;
  }
  return out;
}

export interface Pair {
  a: number;
  b: number;
  s: number;
}

/**
 * 依「每個節點最多 max 條」「相似度至少 min」挑出要連的節點對：從最像的開始，兩端都還沒滿才連。
 * linked(a, b)：已經有連結的不再算進來（也不佔名額）。
 */
export function pickPairs(nb: Neighbor[][], max: number, min: number, linked: (a: number, b: number) => boolean = () => false): Pair[] {
  const cand: Pair[] = [];
  nb.forEach((list, i) => {
    for (const { j, s } of list) if (s >= min && i < j) cand.push({ a: i, b: j, s });
    // 只出現在對方清單的（i > j）也要算：補上
    for (const { j, s } of list) if (s >= min && i > j && !nb[j].some((x) => x.j === i)) cand.push({ a: j, b: i, s });
  });
  cand.sort((x, y) => y.s - x.s);
  const deg = new Map<number, number>();
  const out: Pair[] = [];
  for (const p of cand) {
    if (linked(p.a, p.b)) continue;
    const da = deg.get(p.a) ?? 0;
    const db = deg.get(p.b) ?? 0;
    if (da >= max || db >= max) continue;
    deg.set(p.a, da + 1);
    deg.set(p.b, db + 1);
    out.push(p);
  }
  return out;
}

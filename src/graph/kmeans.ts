/**
 * 向量分群（AI 排版的「依向量相似」）：嵌入向量正規化後用餘弦相似度做 k-means（spherical k-means）。
 * 純計算、不呼叫 AI；亂數有固定種子，同樣的輸入得到同樣的結果。
 */

export type Vec = Float32Array;

export function normalize(v: ArrayLike<number>): Vec {
  const out = Float32Array.from(v);
  let s = 0;
  for (let i = 0; i < out.length; i++) s += out[i] * out[i];
  const n = Math.sqrt(s) || 1;
  for (let i = 0; i < out.length; i++) out[i] /= n;
  return out;
}

function dot(a: Vec, b: Vec): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/** 固定種子的亂數（mulberry32） */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface KMeans {
  /** 每個向量屬於第幾群 */
  assign: Int32Array;
  /** 各群的中心（已正規化） */
  centroids: Vec[];
}

/** vecs 要先正規化。k-means++ 挑初始中心，最多 iters 輪或不再變動為止。 */
export function kmeans(vecs: Vec[], k: number, iters = 30, seed = 1): KMeans {
  const n = vecs.length;
  k = Math.max(1, Math.min(k, n));
  const rand = rng(seed);
  // k-means++：離已選中心越遠（1 - 相似度）越容易被選
  const centroids: Vec[] = [Float32Array.from(vecs[Math.floor(rand() * n)])];
  const best = new Float64Array(n).fill(Infinity);
  while (centroids.length < k) {
    const c = centroids[centroids.length - 1];
    let total = 0;
    for (let i = 0; i < n; i++) {
      const d = Math.max(0, 1 - dot(vecs[i], c));
      if (d < best[i]) best[i] = d;
      total += best[i] * best[i];
    }
    let r = rand() * total;
    let pick = n - 1;
    for (let i = 0; i < n; i++) {
      r -= best[i] * best[i];
      if (r <= 0) {
        pick = i;
        break;
      }
    }
    centroids.push(Float32Array.from(vecs[pick]));
  }
  const assign = new Int32Array(n).fill(-1);
  const dim = vecs[0]?.length ?? 0;
  for (let it = 0; it < iters; it++) {
    let moved = 0;
    for (let i = 0; i < n; i++) {
      let bi = 0;
      let bs = -Infinity;
      for (let j = 0; j < centroids.length; j++) {
        const s = dot(vecs[i], centroids[j]);
        if (s > bs) {
          bs = s;
          bi = j;
        }
      }
      if (assign[i] !== bi) {
        assign[i] = bi;
        moved++;
      }
    }
    if (!moved) break;
    const sums = centroids.map(() => new Float32Array(dim));
    const counts = new Int32Array(centroids.length);
    for (let i = 0; i < n; i++) {
      const s = sums[assign[i]];
      for (let d = 0; d < dim; d++) s[d] += vecs[i][d];
      counts[assign[i]]++;
    }
    for (let j = 0; j < centroids.length; j++) {
      // 空的群：從最不像自己中心的向量重新開始
      if (!counts[j]) {
        let wi = 0;
        let ws = Infinity;
        for (let i = 0; i < n; i++) {
          const s = dot(vecs[i], centroids[assign[i]]);
          if (s < ws) {
            ws = s;
            wi = i;
          }
        }
        centroids[j] = Float32Array.from(vecs[wi]);
      } else centroids[j] = normalize(sums[j]);
    }
  }
  return { assign, centroids };
}

/**
 * 分群的好壞（簡化的輪廓係數，越大越好）：每個向量和自己中心的距離 a、和最近的其他中心的距離 b，取 (b - a) / max(a, b) 的平均。
 * 用中心算（不是逐對），幾千個向量也很快。
 */
export function score(vecs: Vec[], r: KMeans): number {
  if (r.centroids.length < 2) return -1;
  let sum = 0;
  for (let i = 0; i < vecs.length; i++) {
    const a = 1 - dot(vecs[i], r.centroids[r.assign[i]]);
    let b = Infinity;
    for (let j = 0; j < r.centroids.length; j++) if (j !== r.assign[i]) b = Math.min(b, 1 - dot(vecs[i], r.centroids[j]));
    const m = Math.max(a, b);
    sum += m > 0 ? (b - a) / m : 0;
  }
  return sum / vecs.length;
}

/** 自動決定分幾群：在 [min, max] 之間試，挑分數最高的（向量很多時只用平均挑的一部分來試） */
export function autoK(vecs: Vec[], min: number, max: number, sample = 600): number {
  const pool = vecs.length > sample ? Array.from({ length: sample }, (_, i) => vecs[Math.floor((i * vecs.length) / sample)]) : vecs;
  max = Math.min(max, pool.length);
  let bestK = Math.min(min, max);
  let bestS = -Infinity;
  for (let k = Math.min(min, max); k <= max; k++) {
    const s = score(pool, kmeans(pool, k, 20, k));
    if (s > bestS) {
      bestS = s;
      bestK = k;
    }
  }
  return bestK;
}

/** 每群最靠近中心的幾個（給 AI 看來取群名） */
export function representatives(vecs: Vec[], r: KMeans, per: number): number[][] {
  return r.centroids.map((c, j) => {
    const idx: number[] = [];
    for (let i = 0; i < vecs.length; i++) if (r.assign[i] === j) idx.push(i);
    return idx
      .map((i) => [i, dot(vecs[i], c)] as const)
      .sort((x, y) => y[1] - x[1])
      .slice(0, per)
      .map(([i]) => i);
  });
}

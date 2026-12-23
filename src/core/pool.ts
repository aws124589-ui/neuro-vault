/**
 * 併發的小工具：一次最多同時跑幾個工作（線上服務的併發，見 ai/config.ts 的 parallelLimit）。
 */

/**
 * 依序開始 items 的工作，同時最多 limit 個；stopped() 為 true 後不再開始新的（已經開始的會跑完）。
 * work 要自己處理錯誤（拋出的錯誤會讓整批提早結束）。
 */
export async function pool<T>(items: T[], limit: number, work: (item: T, i: number) => Promise<void>, stopped: () => boolean = () => false): Promise<void> {
  let next = 0;
  const runner = async () => {
    while (!stopped() && next < items.length) {
      const i = next++;
      await work(items[i], i);
    }
  };
  const n = Math.max(1, Math.min(Math.floor(limit) || 1, items.length));
  await Promise.all(Array.from({ length: n }, runner));
}

/** 閘門：同時最多 n 個 fn 在跑，其他的排隊（好幾層 pool 疊在一起時，用它限制總數） */
export function gate(n: number): <R>(fn: () => Promise<R>) => Promise<R> {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async (fn) => {
    if (active >= Math.max(1, n)) await new Promise<void>((r) => waiting.push(r));
    active++;
    try {
      return await fn();
    } finally {
      active--;
      waiting.shift()?.();
    }
  };
}

/** 排隊執行：同時開始的工作，改動圖的部分一個接一個做，不會交錯 */
export function serial(): <R>(fn: () => Promise<R>) => Promise<R> {
  let tail: Promise<unknown> = Promise.resolve();
  return (fn) => {
    const p = tail.then(fn, fn);
    tail = p.catch(() => {});
    return p;
  };
}

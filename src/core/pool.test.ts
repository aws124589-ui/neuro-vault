import { describe, expect, it } from "vitest";
import { gate, pool, serial } from "./pool";

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("併發", () => {
  it("同時最多 limit 個，全部都會做到", async () => {
    let running = 0;
    let peak = 0;
    const done: number[] = [];
    await pool([1, 2, 3, 4, 5, 6, 7], 3, async (x) => {
      peak = Math.max(peak, ++running);
      await tick(5);
      running--;
      done.push(x);
    });
    expect(peak).toBe(3);
    expect(done.sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("limit 是 1 時依序執行；停止後不再開始新的", async () => {
    const order: number[] = [];
    let stop = false;
    await pool([0, 1, 2, 3], 1, async (x) => {
      order.push(x);
      if (x === 1) stop = true;
    }, () => stop);
    expect(order).toEqual([0, 1]);
    await pool([], 5, async () => {});
  });

  it("閘門：好幾層併發疊在一起，總數也不超過 n", async () => {
    const g = gate(3);
    let running = 0;
    let peak = 0;
    await pool([1, 2, 3, 4], 4, () =>
      pool([1, 2, 3], 3, () =>
        g(async () => {
          peak = Math.max(peak, ++running);
          await tick(3);
          running--;
        }),
      ),
    );
    expect(peak).toBe(3);
  });

  it("排隊執行不會交錯，前一個失敗不影響後面", async () => {
    const run = serial();
    const log: string[] = [];
    const a = run(async () => {
      log.push("a1");
      await tick(5);
      log.push("a2");
    });
    const b = run(async () => {
      log.push("b");
      throw new Error("x");
    });
    const c = run(async () => log.push("c"));
    await Promise.allSettled([a, b, c]);
    expect(log).toEqual(["a1", "a2", "b", "c"]);
  });
});

import { describe, expect, it } from "vitest";
import { estimateTokens, RateLimiter } from "./rate-limit";

/** 假時鐘：sleep 直接把時間往前撥 */
function fake() {
  let t = 0;
  const lim = new RateLimiter(
    () => t,
    async (ms) => {
      t += ms;
    },
  );
  return { lim, now: () => t };
}
const never = () => false;
const err = () => new Error("Aborted");

describe("RPM／TPM 限制", () => {
  it("RPM：一分鐘內超過次數就等到最早的那次滿 60 秒", async () => {
    const { lim, now } = fake();
    for (let i = 0; i < 3; i++) await lim.acquire(() => ({ rpm: 3, tpm: 0 }), 10, never, err);
    expect(now()).toBe(0);
    await lim.acquire(() => ({ rpm: 3, tpm: 0 }), 10, never, err);
    expect(now()).toBeGreaterThanOrEqual(60_000);
  });

  it("TPM：輸入加上補記的輸出超過就等；0 是不限制", async () => {
    const { lim, now } = fake();
    const done = await lim.acquire(() => ({ rpm: 0, tpm: 1000 }), 600, never, err);
    done(300);
    expect(lim.wait({ rpm: 0, tpm: 1000 }, 200)).toBeGreaterThan(0);
    expect(lim.wait({ rpm: 0, tpm: 0 }, 200)).toBe(0);
    await lim.acquire(() => ({ rpm: 0, tpm: 1000 }), 200, never, err);
    expect(now()).toBeGreaterThanOrEqual(60_000);
  });

  it("單一請求本身超過 TPM 時，窗口空了就放行", async () => {
    const { lim } = fake();
    expect(lim.wait({ rpm: 0, tpm: 100 }, 5000)).toBe(0);
  });

  it("等待中按停止會丟出中止", async () => {
    const { lim } = fake();
    await lim.acquire(() => ({ rpm: 1, tpm: 0 }), 1, never, err);
    let stop = false;
    const p = lim.acquire(() => ({ rpm: 1, tpm: 0 }), 1, () => stop, err);
    stop = true;
    await expect(p).rejects.toThrow("Aborted");
  });

  it("字數估計 token", () => {
    expect(estimateTokens("你好世界")).toBe(4);
    expect(estimateTokens("hello world!")).toBe(3);
  });
});

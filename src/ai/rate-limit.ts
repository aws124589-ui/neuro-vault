/**
 * 線上服務的 RPM（每分鐘請求數）／TPM（每分鐘 token 數）限制：送出前先看最近 60 秒用了多少，超過就等。
 * token 數在送出前用字數估計（中日韓一字約一個 token，其他約四個字元一個），回覆回來後再補上輸出的估計。
 * 0 表示不限制。只是避免被服務擋下（429）的節流，不是精確的計費。
 */

const WINDOW = 60_000;

export interface Limits {
  rpm: number;
  tpm: number;
}

/** 字數估計 token（和 Rust usage::estimate 相同） */
export function estimateTokens(text: string): number {
  let cjk = 0;
  let other = 0;
  for (const c of text) {
    if (c.codePointAt(0)! >= 0x2e80) cjk++;
    else if (c.trim()) other++;
  }
  return cjk + Math.ceil(other / 4);
}

export class RateLimiter {
  private log: { at: number; tokens: number }[] = [];

  constructor(
    private now: () => number = Date.now,
    private sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  private prune(): void {
    const t = this.now();
    while (this.log.length && t - this.log[0].at >= WINDOW) this.log.shift();
  }

  /** 現在可以送出嗎；不行時回傳要等幾毫秒 */
  wait(limits: Limits, tokens: number): number {
    this.prune();
    const used = this.log.reduce((n, x) => n + x.tokens, 0);
    const rpmOk = !limits.rpm || this.log.length < limits.rpm;
    // 一個請求本身就超過 TPM 時，窗口空了就放行（不然永遠送不出去）
    const tpmOk = !limits.tpm || used + tokens <= limits.tpm || !this.log.length;
    if (rpmOk && tpmOk) return 0;
    return Math.max(50, WINDOW - (this.now() - this.log[0].at));
  }

  /**
   * 等到可以送出，記下這次請求；回傳之後補記輸出 token 用的函式。
   * aborted() 為 true 時丟出 abortError（等待中被使用者停止）。
   */
  async acquire(limits: () => Limits, tokens: number, aborted: () => boolean, abortError: () => Error): Promise<(more: number) => void> {
    for (;;) {
      if (aborted()) throw abortError();
      const ms = this.wait(limits(), tokens);
      if (!ms) break;
      // 分段等，才能及時反應停止與設定的變更
      await this.sleep(Math.min(ms, 500));
    }
    const entry = { at: this.now(), tokens };
    this.log.push(entry);
    return (more) => {
      entry.tokens += more;
    };
  }
}

/** 增強補齊的強度（問幾題）：範圍與預設。獨立成檔案，設定（state/settings.ts）引用時不會繞回提示詞模組 */
export const BOOST_MIN = 1;
export const BOOST_MAX = 10;
export const BOOST_DEF = 3;

export const clampBoost = (n: unknown): number => {
  const v = Math.round(Number(n));
  return Number.isFinite(v) ? Math.min(BOOST_MAX, Math.max(BOOST_MIN, v)) : BOOST_DEF;
};

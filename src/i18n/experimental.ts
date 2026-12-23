/**
 * 實驗中的功能：還沒完成或還沒實測。
 * 這裡登記的介面文字，t() 會自動在後面加上「（實驗）」，讓使用者知道它還在改進、歡迎給意見。
 * 一個功能驗證完成就刪掉它那一筆，所有標示一起消失。
 */
import type { Key } from "./index";

export const EXPERIMENTAL: Record<string, Key[]> = {
  /** 拖進對話頁還沒實測（圖片與掃描版 PDF 2026-10-06 已實測） */
  attach: ["chat.attach", "chat.attach.title"],
  /** 演化資料的聯想實驗：三種做法還沒用真實模型比較過效果 */
  evolveX: ["auto.p.xBranch", "auto.p.xFar", "auto.p.xDiverge"],
};

export const EXPERIMENTAL_KEYS: ReadonlySet<string> = new Set(Object.values(EXPERIMENTAL).flat());

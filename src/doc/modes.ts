/**
 * 自動整理檔案的「拆解方式」（清單驅動：新增一種只要在 MODES 加一筆，並補上提示詞 doc.mode.<id>.head／fields、介面文字與說明 Q&A）。
 * 四種都沿用文件分析的流程（切段 → 逐段抽出 → 合併重複 → 整併到上限 → 找關聯），只換每段要抽出什麼；
 * 結果一樣是「總覽節點＋一群節點＋出處」，所以建立分頁、頁碼出處都共用。
 */
import type { Key } from "../i18n";

export const MODE_IDS = ["concepts", "summary", "qa", "timeline"] as const;
export type ModeId = (typeof MODE_IDS)[number];

export interface DocMode {
  id: ModeId;
  icon: string;
  label: Key;
  desc: Key;
  /** 節點之間的連結：relate＝請 AI 找關聯（抽概念）；none＝只連到總覽；sequence＝依先後串成一條線 */
  links: "relate" | "none" | "sequence";
  /** 排法：ring＝圍著總覽一圈；line＝由左到右一排（時間線） */
  layout: "ring" | "line";
}

export const MODES: DocMode[] = [
  { id: "concepts", icon: "🧩", label: "af.m.concepts", desc: "af.m.concepts.desc", links: "relate", layout: "ring" },
  { id: "summary", icon: "📝", label: "af.m.summary", desc: "af.m.summary.desc", links: "none", layout: "ring" },
  { id: "qa", icon: "❓", label: "af.m.qa", desc: "af.m.qa.desc", links: "none", layout: "ring" },
  { id: "timeline", icon: "🕒", label: "af.m.timeline", desc: "af.m.timeline.desc", links: "sequence", layout: "line" },
];

export const modeOf = (id: string): DocMode => MODES.find((m) => m.id === id) ?? MODES[0];

/** 強度：每份文件最多幾個節點＝AI 設定的「文件分析的節點數上限」× 倍數 */
export const STRENGTHS = { light: 0.5, normal: 1, deep: 1.5 } as const;
export type Strength = keyof typeof STRENGTHS;
export const nodesFor = (base: number, s: Strength) => Math.max(4, Math.round(base * (STRENGTHS[s] ?? 1)));

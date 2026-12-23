import { type AiSettings, DEFAULT_AI } from "../ai/config";
import { DEFAULT_TIER_CUTS } from "../graph/tiers";
import { createStore } from "../core/store";
import { DEFAULT_LANG, type Lang } from "../i18n";
import { type CustomTheme, DEFAULT_THEME } from "../theme/themes";
import type { PromptOverrides } from "../ai/prompts/editable";
import type { AiParams } from "../ai/params";
import { type BuildLevel, type ChatMode, DEFAULT_LEVEL, DEFAULT_MODE } from "../ai/chat";
import { DEFAULT_LAYOUT, type LayoutPrefs } from "../graph/layout-prefs";
import { DEFAULT_KB, type KbSettings } from "../ai/kb-config";
import { DEFAULT_ORGANIZE, type OrganizeSettings } from "../organize/config";
import { BOOST_DEF } from "../ai/boost-level";

/** 可以拖曳調寬度的大視窗與右側面板（清單驅動：新增一個只要加一筆，CSS 用 var(--dlg-<id>)，並呼叫 makeResizable） */
export const DLGS = ["chat", "overview", "settings", "panel", "kbm", "cim", "tabmenu", "nmleft", "nmside"] as const;
export type DlgId = (typeof DLGS)[number];
/** 可以從右上角拖曳調大小的浮動面板（CSS 用 var(--box-<id>-w)、var(--box-<id>-h)，並呼叫 makeCornerResizable） */
export const BOXES = ["qa", "assist", "refs"] as const;
export type BoxId = (typeof BOXES)[number];

/**
 * 介面設定。存在程式設定資料夾的 settings.json（見 persist-settings.ts），
 * 不屬於知識庫，也不會被匯出。
 */
/** 閒置自動鎖定最多幾分鐘 */
export const AUTO_LOCK_MAX = 240;

export interface Settings {
  /** 主題 id（內建主題或自訂主題）；舊版的「辦公模式」= office */
  theme: string;
  /** 使用者的自訂主題 */
  customThemes: CustomTheme[];
  /** 視覺特效（光暈、掃描線、動畫） */
  fx: boolean;
  /** 操作時的提示音（ui/sound.ts） */
  sound: boolean;
  /** 提示音的音量（0～100） */
  soundVol: number;
  /** 畫出連結線（關閉時只畫選取、滑鼠所指節點的連結；問答的路徑照樣亮出） */
  showLinks: boolean;
  /** 節點名稱下方的編號與等級 */
  meta: boolean;
  /** 大視窗拖曳後的寬度（px；0 表示預設寬度），每個視窗分開記 */
  dlgPx: Record<DlgId, number>;
  /** 浮動面板拖曳後的大小（0 = 預設） */
  boxPx: Record<BoxId, { w: number; h: number }>;
  /** 頂部顯示座標 */
  coords: boolean;
  /** 節點等級的分位（連結數前幾 %，最多 3 層，由小到大；預設 5／15／25，見 graph/tiers.ts） */
  tiers: number[];
  /** 保存「對話」的紀錄（問答不保存） */
  saveChats: boolean;
  /** 對話的情境（問題、閒聊、討論、編寫代碼） */
  chatMode: ChatMode;
  /** 邊聊邊建圖的強度（精簡、標準、積極） */
  buildLevel: BuildLevel;
  /** 邊聊邊建圖「直接寫入」：不經草稿，回答時直接把節點、連結、狀態寫進知識庫（一輪一個復原點） */
  chatDirect: boolean;
  /** 程式碼語法高亮的配色風格（ui/code-hl.ts 的 CODE_STYLES；認不得的照「跟隨主題」） */
  codeStyle: string;
  /** 介面語言（AI 的預設提示詞也跟著切換） */
  lang: Lang;
  /** 右側面板是否展開 */
  panelOpen: boolean;
  /** 工具列收合：只留設定、AI 助手與收合按鈕 */
  tbFold: boolean;
  /** 右下角的快捷鍵說明收起來 */
  hintFold: boolean;
  /** 關閉 AI：程式不送出任何 AI 請求（含嵌入模型），用到 AI 的功能入口都隱藏（ai/client.ts 擋住） */
  aiOff: boolean;
  /** 筆記模式左邊的目錄是否展開 */
  noteIdx: boolean;
  /** 筆記模式左邊：false 是目錄（照索引的排序列出），true 是索引（依關係排成資料夾式的樹） */
  noteTree: boolean;
  /** 第一次啟動時已經顯示過 AI 安裝引導（之後只從「設定 → 環境」打開） */
  aiSetupSeen: boolean;
  /** 右側面板上方預覽框的高度（px；0 = 預設） */
  pvH: number;
  /** 索引排序：連結數、建立順序、A–Z */
  sortKey: "deg" | "id" | "az";
  /** 1 升冪、-1 降冪（連結數固定由多到少） */
  sortDir: 1 | -1;
  /** 閒置幾分鐘後自動鎖上解鎖中的分頁；0 表示不自動鎖定（預設 15） */
  autoLock: number;
  /** AI 服務與模型（金鑰不在這裡） */
  ai: AiSettings;
  /** 使用者改過的 AI 提示詞（依語言；只存和預設不同的部分） */
  prompts: PromptOverrides;
  /** AI 參數，依功能分開（沒開啟的參數照程式預設） */
  aiParams: AiParams;
  /** 工具列的自訂按鈕：數量（0–MAX_QUICK）與每個按鈕指定的功能 id（空字串表示未指定） */
  quick: { count: number; slots: string[] };
  /** 授權給 AI 自動操作的分頁 id（自動處理時不再逐步確認；只能新增與補充，見 src/auto/flows.ts） */
  aiAuthorized: string[];
  /** AI 排版上次的設定 */
  layout: LayoutPrefs;
  /** 向量連結：每個節點最多幾條、相似度至少多少 */
  vecLink: { max: number; min: number };
  /** 自動整理檔案：偏好、排好的工作、整理過的檔案（organize/config.ts） */
  organize: OrganizeSettings;
  /** 個人知識庫的嵌入模型（服務的位址與金鑰沿用 ai） */
  kb: KbSettings;
  /** 增強補齊的強度（問幾題，1～10）；節點面板、總覽、AI 自動處理共用 */
  /** AI 自動處理各流程的參數（流程 id → 參數 id → 值；「設定 → AI 功能管理」與自動處理對話框共用，沒記過的用預設） */
  autoParams: Record<string, Record<string, number>>;
  boost: number;
}


/** 自訂按鈕最多幾個 */
export const MAX_QUICK = 16;

export const settings = createStore<Settings>({
  theme: DEFAULT_THEME,
  customThemes: [],
  fx: true,
  sound: true,
  soundVol: 50,
  showLinks: true,
  meta: true,
  coords: true,
  tiers: DEFAULT_TIER_CUTS,
  dlgPx: { chat: 0, overview: 0, settings: 0, panel: 0, kbm: 0, cim: 0, tabmenu: 0, nmleft: 0, nmside: 0 },
  boxPx: { qa: { w: 0, h: 0 }, assist: { w: 0, h: 0 }, refs: { w: 0, h: 0 } },
  saveChats: true,
  chatMode: DEFAULT_MODE,
  buildLevel: DEFAULT_LEVEL,
  chatDirect: false,
  codeStyle: "theme",
  lang: DEFAULT_LANG,
  panelOpen: true,
  tbFold: false,
  hintFold: false,
  noteIdx: true,
  noteTree: false,
  aiOff: false,
  aiSetupSeen: false,
  pvH: 0,
  sortKey: "deg",
  sortDir: 1,
  autoLock: 15,
  ai: DEFAULT_AI,
  prompts: {},
  aiParams: {},
  quick: { count: 2, slots: [] },
  aiAuthorized: [],
  layout: DEFAULT_LAYOUT,
  vecLink: { max: 3, min: 0.7 },
  organize: DEFAULT_ORGANIZE,
  kb: DEFAULT_KB,
  boost: BOOST_DEF,
  autoParams: {},
});

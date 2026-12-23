/**
 * 可以被呼叫的功能 id 與設定頁分類 id 的總表。
 * 自訂按鈕（quick-bar）、設定頁（settings-page）、說明 Q&A（help/）都以這裡為準：
 * - main.ts 用 Record<ActionId, …> 登記功能，少一個或多一個都無法編譯
 * - Q&A 的「功能：」只能寫這裡有的 id，而且每個 id 至少要有一條 Q&A 提到（help.test.ts 檢查）
 * 新增功能時在這裡加一筆，再補上登記與 Q&A。
 */
export const ACTION_IDS = [
  "overview",
  "note",
  "qa",
  "chat",
  "add",
  "pinAll",
  "clearActive",
  "clearPage",
  "resetView",
  "undo",
  "redo",
  "search",
  "light",
  "fx",
  "sound",
  "links",
  "newTab",
  "doc",
  "autoFiles",
  "chatImport",
  "export",
  "import",
  "lockAll",
  "settings",
  "aiSettings",
  "lockMgr",
  "assist",
  "cluster",
  "vecLink",
  "evolve",
  "clue",
  "autoFill",
  "unlinkAll",
  "clearZones",
  "dupTab",
  "tabManager",
  "library",
  "fillShort",
  "tour",
  "aiSetup",
  "aiOff",
] as const;
export type ActionId = (typeof ACTION_IDS)[number];

/** 會改動或取代資料的功能：AI 助手建議時，按下去要先再確認一次 */
export const DANGER_ACTIONS: readonly ActionId[] = ["clearPage", "import", "unlinkAll"];

/**
 * 用到 AI 的功能：「關閉 AI」時自訂按鈕、「更多」選單都不顯示它們（不是顯示「前往 AI 設定」）。
 * AI 助手不在這裡：關閉 AI 時它照樣能搜尋說明；AI 排版也不在：「只排整齊」不用 AI。
 */
export const AI_ACTIONS: readonly ActionId[] = ["qa", "chat", "doc", "autoFiles", "evolve", "clue", "autoFill", "fillShort", "vecLink", "aiSetup"];

/** 安全相關的功能（鎖定）：AI 助手不給這些按鈕，只給打開「密碼與鎖定」的 lockMgr（安全操作一律由使用者自己做） */
export const ASSIST_HIDDEN: readonly ActionId[] = ["lockAll"];

export const SECTION_IDS = ["appearance", "theme", "language", "env", "ai", "aifeat", "prompts", "kb", "chats", "lock", "quick", "help"] as const;
export type SectionId = (typeof SECTION_IDS)[number];

export const isActionId = (v: string): v is ActionId => (ACTION_IDS as readonly string[]).includes(v);
export const isSectionId = (v: string): v is SectionId => (SECTION_IDS as readonly string[]).includes(v);

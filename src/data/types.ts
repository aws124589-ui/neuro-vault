/**
 * 知識庫資料的型別，欄位名稱與 docs/data-format.md 完全一致（snake_case）。
 * enum 欄位以 string 接收：遇到不認得的值時由呼叫端略過，而不是報錯（§0-6）。
 */

export type CreatedBy = "human" | "ai" | "legacy";

export interface Point {
  x: number;
  y: number;
}

export interface Camera {
  x: number;
  y: number;
  z: number;
}

export interface Zone {
  bx: number;
  by: number;
  color: string;
}

export interface Tab {
  id: string;
  name: string;
  position: number;
  locked: boolean;
  file_storage: string;
  anchor: Point;
  camera: Camera | null;
  zones: Zone[];
  created_at: number;
  updated_at: number;
}

/** 分頁的統計（分頁管理視窗；鎖定中的分頁沒有） */
/** 合併分頁的結果 */
export interface MergeReport {
  tab: Tab;
  /** 比對了幾個節點 */
  compared: number;
  /** 和別的節點重複的節點數（不含保留的那一個） */
  duplicates: number;
  /** 實際併掉的節點數 */
  removed: number;
  skipped: string[];
}

/** 檔案管理器的清單（跨分頁；鎖定中的分頁不列出） */
export interface LibNode {
  id: string;
  tab_id: string;
  seq: number;
  type: string;
  title: string;
  /** 內文的字數 */
  chars: number;
  links: number;
  attachments: number;
  created_by: string;
  created_at: number;
  updated_at: number;
}
export interface LibChat {
  id: string;
  tab_id: string;
  title: string;
  origin: string;
  messages: number;
  /** 訊息內容的位元組數 */
  bytes: number;
  created_at: number;
  updated_at: number;
}
/** 附件指向的來源（對話來源不列） */
export interface LibSource {
  id: string;
  tab_id: string;
  kind: string;
  uri: string | null;
  title: string;
  storage: string;
  /** 有幾個附件用到它 */
  uses: number;
  /** 用到它的第一個節點 */
  node_id: string | null;
  created_at: number;
  /** 磁碟上的狀態：file／dir／missing；網址與沒有路徑的是空字串 */
  disk: "" | "file" | "dir" | "missing";
  /** 檔案的位元組數（disk = file 時才有） */
  file_size: number | null;
}
/** 知識庫資料夾佔用的空間（位元組） */
export interface VaultUsage {
  dir: string;
  db: number;
  backups: number;
  backup_count: number;
  files: number;
  other: number;
}
export interface Library {
  nodes: LibNode[];
  chats: LibChat[];
  sources: LibSource[];
}

export interface TabStats {
  id: string;
  nodes: number;
  links: number;
  /** 節點標題與內文的字數 */
  chars: number;
  /** 文字內容（節點、連結備註、對話）的位元組數，加上複製進知識庫的檔案 */
  bytes: number;
  chats: number;
  /** 最後修改：分頁、節點、連結、對話裡最新的一個 */
  edited_at: number;
}

export interface Node {
  id: string;
  tab_id: string;
  seq: number;
  type: string;
  title: string;
  body: string;
  color: string | null;
  x: number;
  y: number;
  pinned: boolean;
  /** 狀態（問題、解法才有；null 是預設，見 core/problem.ts）。舊的備份沒有這個欄位 */
  status?: string | null;
  created_by: string;
  ai_model: string | null;
  confidence: number | null;
  created_at: number;
  updated_at: number;
}

export interface NewNode {
  tab_id: string;
  x: number;
  y: number;
  title?: string;
  body?: string;
  color?: string | null;
  /** AI 產生、使用者確認後加入時填模型名稱（created_by 記成 ai） */
  ai_model?: string | null;
  confidence?: number | null;
  /** 節點類型（§2.7），預設是一般筆記 note */
  type?: string;
  status?: string | null;
}

/** 文件節點：節點本身就是一份檔案，內容不能編輯（§2.7） */
export const FILE_NODE = "file";
export const isFileNode = (n: { type: string }) => n.type === FILE_NODE;
/** 程式碼節點：內文是一段程式碼，不套用內文參照（§2.7） */
export const CODE_NODE = "code";
export const isCodeNode = (n: { type: string }) => n.type === CODE_NODE;
/** 對話節點：代表分頁裡的一段對話紀錄，內容不能編輯（§2.7） */
export const CHAT_NODE = "chat";
export const isChatNode = (n: { type: string }) => n.type === CHAT_NODE;
/** 內容不寫在內文裡（文件、對話節點）：不能編輯內文、不補內文，給 AI 看時即時讀取來源的文字 */
export const isSealedNode = (n: { type: string }) => n.type === FILE_NODE || n.type === CHAT_NODE;

/** 只放要修改的欄位；color 設成 null 代表清除顏色。 */
export interface NodePatch {
  title?: string;
  body?: string;
  color?: string | null;
  x?: number;
  y?: number;
  pinned?: boolean;
  /** null：回到預設狀態 */
  status?: string | null;
}

export interface Relation {
  id: string;
  tab_id: string;
  from_id: string;
  to_id: string;
  type: string;
  note: string;
  created_by: string;
  ai_model: string | null;
  confidence: number | null;
  created_at: number;
  updated_at: number;
}

/** 來源：外部文件（本機檔案、資料夾或網址），屬於某個分頁（§2.4）。 */
export interface Source {
  id: string;
  tab_id: string;
  kind: string;
  uri: string | null;
  storage: string;
  stored_name: string | null;
  title: string;
  mime: string | null;
  size: number | null;
  sha256: string | null;
  page_count: number | null;
  created_at: number;
  updated_at: number;
}

/** 附件：節點掛上的來源＋位置（§2.5）。 */
export interface Attachment {
  id: string;
  node_id: string;
  source_id: string;
  label: string;
  position: number;
  loc_kind: string;
  loc_start: number | null;
  loc_end: number | null;
  loc_anchor: string | null;
  created_at: number;
  updated_at: number;
}

export interface NewAttachment {
  node_id: string;
  label: string;
  kind: "url" | "file";
  uri: string;
  title: string;
  loc_kind: string;
  loc_start: number | null;
  loc_end: number | null;
  loc_anchor: string | null;
}

/** 一個分頁的可復原內容（復原／重做用的快照）。 */
/** 背包放下的結果（Rust store/carry.rs） */
export interface CarryReport {
  /** [原本的 id, 新的 id]；同一個分頁裡移動的節點 id 不變 */
  placed: [string, string][];
  /** 找不到的節點（已被刪除，或分頁受保護） */
  missing: string[];
  /** 移動時斷開的連結數 */
  cut_links: number;
  /** 有節點被移走的原分頁 */
  from_tabs: string[];
}

export interface TabContent {
  nodes: Node[];
  relations: Relation[];
  zones: Zone[];
  sources: Source[];
  attachments: Attachment[];
  citations: Citation[];
}

/** 全域搜尋找到的節點（排序由前端處理）。 */
export interface SearchHit {
  tab_id: string;
  tab_name: string;
  tab_position: number;
  node_id: string;
  seq: number;
  title: string;
  body: string;
  color: string | null;
  /** 附件的名稱與路徑 */
  docs: string;
}

/** 出處（§2.6）。 */
export interface Citation {
  id: string;
  target_kind: string;
  target_id: string;
  source_id: string;
  loc_kind: string;
  loc_start: number | null;
  loc_end: number | null;
  loc_anchor: string | null;
  quote: string;
  created_by: string;
  ai_model: string | null;
  confidence: number | null;
  created_at: number;
  updated_at: number;
}

/** 類型定義（§2.7）。 */
export interface TypeDef {
  key: string;
  applies_to: string;
  name: string;
  directed: boolean;
  color: string | null;
  builtin: boolean;
  created_at: number;
  updated_at: number;
}

/** v4 匯出檔（§4）。 */
export interface ExportFile {
  format: "neurovault";
  version: 4;
  exported_at: number;
  app_version: string;
  /** full（完整備份）／tabs（只匯出挑選的分頁，匯入時加入成新分頁）；舊檔沒有這個欄位，視為完整備份 */
  scope?: "full" | "tabs";
  active_tab: string | null;
  crypto: unknown;
  types: TypeDef[];
  tabs: Tab[];
  tab_secrets: unknown[];
  nodes: Node[];
  relations: Relation[];
  sources: Source[];
  attachments: Attachment[];
  citations: Citation[];
  /** 對話紀錄（§2.8；舊的匯出檔沒有） */
  chats?: Chat[];
  chat_messages?: ChatMessage[];
}

/** 一段對話（§2.8） */
export interface Chat {
  id: string;
  tab_id: string;
  title: string;
  /** 從哪裡來：local（在本程式聊的）、chatgpt、claude、paste（對話搬家） */
  origin: string;
  origin_id: string | null;
  origin_url: string | null;
  /** 書僮的對話屬於哪個節點（§2.8）；一般的對話是 null */
  node_id?: string | null;
  created_at: number;
  updated_at: number;
}

/** 個人知識庫的條目（docs/data-format.md §2.9） */
export interface KbEntry {
  id: string;
  title: string;
  body: string;
  /** node：從節點寫入；file：之後的匯入檔案（不認得的值容忍） */
  source_kind: string;
  source_tab_id: string | null;
  source_node_id: string | null;
  source_label: string | null;
  source_uri: string | null;
  created_at: number;
  updated_at: number;
}

/** 設定頁的清單：條目＋有幾段、幾段已經用目前的嵌入模型建好索引。匯入的檔案不帶內文（body 是空字串），節點照帶（判斷「內容已變更」用） */
export interface KbRow extends KbEntry {
  chunks: number;
  indexed: number;
}

/** 搜尋個人知識庫的結果（每個條目只留最相關的一段） */
export interface KbHit {
  entry_id: string;
  /** 第幾段（從 1 開始） */
  seq: number;
  title: string;
  text: string;
  /** 相似度（-1～1，越大越相關） */
  score: number;
  source_kind: string;
  source_tab_id: string | null;
  source_node_id: string | null;
  source_label: string | null;
  source_uri: string | null;
}

/** 掃描同步資料夾的結果 */
export interface KbSyncScan {
  /** 新的或改過的檔案（要匯入） */
  files: PickedFile[];
  /** 檔案已經不在的條目 id（要移除） */
  removed: string[];
  unchanged: number;
  unsupported: number;
  more: boolean;
}

/** 匯入資料夾時找到的檔案 */
export interface KbFolderScan {
  folder: string;
  files: PickedFile[];
  /** 格式不支援、略過的檔案數 */
  unsupported: number;
  /** 超過上限（1000 個），後面的沒有列入 */
  more: boolean;
}

export interface ChatSummary {
  id: string;
  tab_id: string;
  title: string;
  origin: string;
  created_at: number;
  updated_at: number;
  /** 訊息數 */
  count: number;
}

/** 對話訊息附上的檔案（只存連結） */
export interface ChatFile {
  name: string;
  path: string;
  size: number | null;
}

export interface ChatMessage {
  id: string;
  chat_id: string;
  seq: number;
  role: "user" | "assistant";
  content: string;
  ai_model: string | null;
  /** 附上的檔案：只存連結（§2.8） */
  files: ChatFile[];
  /** 反白詢問書僮時引用的文字（§2.8） */
  quote?: string | null;
  created_at: number;
  updated_at: number;
}

export interface ImportReport {
  tabs: number;
  nodes: number;
  relations: number;
  sources: number;
  attachments: number;
  citations: number;
  chats: number;
  /** 個人知識庫的條目（完整備份才有） */
  kb_entries?: number;
  /** 增量匯入時已經有而略過的分頁數 */
  existing?: number;
  /** 匯入的加密分頁（維持鎖定） */
  encrypted?: number;
  skipped: string[];
}

export interface LockStatus {
  has_password: boolean;
  level: string | null;
  /** 解鎖中的鎖定分頁 */
  unlocked: string[];
}

/** 建立關係時的來源（對應 Rust relations::Origin） */
export interface RelationOrigin {
  created_by?: string;
  ai_model?: string | null;
  note?: string;
  confidence?: number | null;
}

/** 使用者選取或拖進來、等待分析的檔案 */
export interface PickedFile {
  token: string;
  name: string;
  path: string;
  size: number;
  /** 修改時間（Unix 毫秒；讀不到時是 0） */
  modified: number;
}

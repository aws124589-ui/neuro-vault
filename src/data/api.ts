/**
 * 前端唯一的資料存取入口。所有讀寫都經過這裡轉給 Rust 端（src-tauri/src/store），
 * 功能模組不直接呼叫 invoke，也不需要知道資料存在哪裡。
 * 失敗時丟出的 Error.message 是可以直接顯示給使用者的中文訊息。
 */
import type { ImportedChat } from "../io/chat-import/types";
import type { UsageFile } from "../ai/usage-stats";
import { Channel, invoke } from "@tauri-apps/api/core";
import type { CarryReport, RelationOrigin } from "./types";
import type { KbEntry, KbFolderScan, KbRow, KbSyncScan } from "./types";
import type { Library, MergeReport, VaultUsage } from "./types";
import type { Chat, ChatFile, ChatMessage, ChatSummary, Citation, PickedFile } from "./types";
import type { Attachment, Camera, ExportFile, ImportReport, LockStatus, NewAttachment, NewNode, Node, NodePatch, Relation, SearchHit, Source, Tab, TabContent, TabStats } from "./types";

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw new Error(typeof e === "string" ? e : String(e));
  }
}

export const tabs = {
  list: () => call<Tab[]>("tabs_list"),
  nodeCounts: async () => new Map(await call<[string, number][]>("tab_node_counts")),
  /** 每個分頁的統計（鎖定中的分頁不列出） */
  stats: () => call<TabStats[]>("tab_stats"),
  create: (name: string) => call<Tab>("tab_create", { name }),
  rename: (id: string, name: string) => call<Tab>("tab_rename", { id, name }),
  /** 複製成新分頁（放在原分頁右邊；不複製對話紀錄；加密的分頁不能複製） */
  duplicate: (id: string, name: string) => call<Tab>("tab_duplicate", { id, name }),
  /** 合併分頁：複製成一個新分頁（原分頁保留）；zones 是要不要帶區塊顏色 */
  merge: (tabIds: string[], name: string, dedupe: boolean, zones: boolean) => call<MergeReport>("tab_merge", { tabIds, name, dedupe, zones }),
  move: (id: string, index: number) => call<void>("tab_move", { id, index }),
  /** 加密的分頁要密碼（即使已經解鎖） */
  remove: (id: string, password: string | null = null) => call<void>("tab_delete", { id, password }),
  setCamera: (id: string, camera: Camera) => call<void>("tab_set_camera", { id, camera }),
  setZone: (id: string, bx: number, by: number, color: string | null) => call<void>("tab_set_zone", { id, bx, by, color }),
  /** 把分頁內容整批換成快照（復原／重做） */
  replaceContent: (id: string, content: TabContent) => call<void>("tab_replace_content", { id, content }),
  /** 目前分頁的 id；知識庫是空的時候會先建立一個預設分頁。 */
  active: () => call<string>("active_tab_get"),
  setActive: (id: string) => call<void>("active_tab_set", { id }),
};

export const nodes = {
  list: (tabId: string) => call<Node[]>("nodes_list", { tabId }),
  create: (node: NewNode) => call<Node>("node_create", { node }),
  update: (id: string, patch: NodePatch) => call<Node>("node_update", { id, patch }),
  /** 整批寫回位置 [id, x, y]；不算內容修改 */
  setPositions: (items: [string, number, number][]) => call<void>("nodes_set_positions", { items }),
  remove: (id: string) => call<void>("node_delete", { id }),
  /** 背包：把節點放到 to 分頁，以 (x, y) 為中心（keep：複製；否則移動，原節點在同一個交易裡刪除） */
  carry: (items: { node_id: string; keep: boolean }[], to: string, x: number, y: number) => call<CarryReport>("nodes_carry", { items, to, x, y }),
};

export const relations = {
  list: (tabId: string) => call<Relation[]>("relations_list", { tabId }),
  /** origin：接受 AI 建議時記錄來源（created_by = "ai"、模型、理由、信心程度） */
  create: (fromId: string, toId: string, kind = "related", origin?: RelationOrigin) =>
    call<Relation>("relation_create", { fromId, toId, kind, origin: origin ?? null }),
  remove: (id: string) => call<void>("relation_delete", { id }),
  /** 改關係類型（同一筆，出處跟著）；fromId 是有方向時的起點（必須是兩端之一） */
  retype: (id: string, kind: string, fromId: string) => call<Relation>("relation_retype", { id, kind, fromId }),
  /** 整批建立（同一個分頁；已經有的、連到自己的略過），回傳實際建立的 */
  createMany: (items: { from_id: string; to_id: string; origin: RelationOrigin }[], kind = "related") => call<Relation[]>("relations_create_many", { items, kind }),
};

/** 在所有未鎖定的分頁中搜尋標題、內文與附件。 */
export const search = (query: string) => call<SearchHit[]>("search", { query });

/** 檔案管理器：跨分頁的節點、對話、附件來源（鎖定中的分頁不列出） */
export const library = () => call<Library>("library_list");
/** 知識庫資料夾佔用的空間 */
export const libraryUsage = () => call<VaultUsage>("library_usage");

export const attachments = {
  list: (tabId: string) => call<{ sources: Source[]; attachments: Attachment[] }>("attachments_list", { tabId }),
  add: (attachment: NewAttachment) => call<[Attachment, Source]>("attachment_add", { attachment }),
  remove: (id: string) => call<void>("attachment_remove", { id }),
  /** 用系統預設的程式開啟（路徑由 Rust 依 id 查出） */
  open: (id: string) => call<void>("attachment_open", { id }),
};

/** 密碼鎖。password 為 null 時使用這次已經驗證過的金鑰。 */
export const lock = {
  status: () => call<LockStatus>("lock_status"),
  setPassword: (level: string, password: string) => call<void>("password_set", { level, password }),
  changePassword: (old: string, level: string, password: string) => call<void>("password_change", { old, level, password }),
  removePassword: (password: string) => call<void>("password_remove", { password }),
  protect: (id: string, password: string | null) => call<void>("tab_protect", { id, password }),
  unlock: (id: string, password: string | null) => call<void>("tab_unlock", { id, password }),
  relock: (id: string) => call<void>("tab_relock", { id }),
  lockAll: () => call<void>("lock_all"),
  /** 永久解除保護：一律要密碼 */
  unprotect: (id: string, password: string) => call<void>("tab_unprotect", { id, password }),
};

/** 介面設定檔（settings.json） */
export const settingsStore = {
  load: () => call<unknown>("settings_load"),
  save: (value: unknown) => call<void>("settings_save", { value }),
  /** 匯出設定檔：跳出存檔對話框；取消時是 null */
  exportFile: (text: string, suggestedName: string) => call<string | null>("settings_export", { text, suggestedName }),
  /** 匯入設定檔：跳出開檔對話框，回傳檔案內容；取消時是 null */
  importRead: () => call<string | null>("settings_import_read"),
};

/** 對話紀錄（§2.8）：屬於分頁；鎖定中的分頁要先解鎖 */
/** 個人知識庫（建立索引與搜尋要呼叫嵌入模型，在 ai/client.ts） */
export const kb = {
  rows: (model: string) => call<KbRow[]>("kb_rows", { model }),
  addNode: (tabId: string, nodeId: string, label: string) => call<KbEntry>("kb_add_node", { tabId, nodeId, label }),
  /** 設定了同步資料夾時：把節點寫成檔案（md／txt／json）放進同步資料夾的 nodes 子資料夾 */
  writeNodeFile: (tabId: string, nodeId: string, label: string, folder: string, format: string) =>
    call<KbEntry>("kb_write_node_file", { tabId, nodeId, label, folder, format }),
  remove: (ids: string[]) => call<number>("kb_delete", { ids }),
  countTab: (tabId: string) => call<number>("kb_count_tab", { tabId }),
  clearVectors: () => call<void>("kb_clear_vectors"),
  /** 匯入檔案：只能匯入使用者在對話框選的檔案（以代號存取） */
  /** images：圖片也可以選（自動整理檔案；個人知識庫只收有文字的） */
  pickFiles: (start?: string, images = false) => call<PickedFile[]>("kb_pick_files", { start: start || null, images }),
  pickFolder: (start?: string, images = false) => call<KbFolderScan | null>("kb_pick_folder", { start: start || null, images }),
  /** 沒有文字等原因略過的檔案：記下狀態，同步時沒改就不再重試 */
  skipFile: (token: string) => call<void>("kb_skip_file", { token }),
  /** 同步資料夾 */
  pickSyncFolder: (start?: string) => call<string | null>("kb_pick_sync_folder", { start: start || null }),
  syncScan: (folder: string, exclude: string[]) => call<KbSyncScan>("kb_sync_scan", { folder, exclude }),
  /** 管理視窗：找不到檔案的條目、同步資料夾裡不在知識庫的檔案、重新匯入、清掉部分向量 */
  missing: () => call<string[]>("kb_missing"),
  unimported: (folder: string, exclude: string[]) => call<string[]>("kb_unimported", { folder, exclude }),
  reimport: (uris: string[]) => call<PickedFile[]>("kb_reimport", { uris }),
  clearVectorsFor: (ids: string[]) => call<void>("kb_clear_vectors_for", { ids }),
  syncRemove: (ids: string[]) => call<number>("kb_sync_remove", { ids }),
  openOllamaSite: () => call<void>("kb_open_ollama_site"),
  addFile: (token: string, body: string) => call<KbEntry>("kb_add_file", { token, body }),
  openFile: (id: string) => call<void>("kb_open_file", { id }),
};

export const chats = {
  list: (tabId: string) => call<ChatSummary[]>("chats_list", { tabId }),
  counts: async () => new Map(await call<[string, number][]>("chat_counts")),
  get: (chatId: string) => call<Chat>("chat_get", { chatId }),
  messages: (chatId: string) => call<ChatMessage[]>("chat_messages", { chatId }),
  create: (tabId: string, title: string) => call<Chat>("chat_create", { tabId, title }),
  append: (chatId: string, role: "user" | "assistant", content: string, aiModel: string | null, files: ChatFile[] = [], quote: string | null = null) =>
    call<ChatMessage>("chat_append", { chatId, role, content, aiModel, files, quote }),
  /** 節點的書僮對話（筆記模式）；還沒有時是 null */
  ofNode: (tabId: string, nodeId: string) => call<Chat | null>("chat_of_node", { tabId, nodeId }),
  /** 節點的書僮對話，沒有時建立 */
  forNode: (tabId: string, nodeId: string, title: string) => call<Chat>("chat_for_node", { tabId, nodeId, title }),
  /** 讀取訊息第 index 個附檔（只能讀知識庫裡記錄的路徑） */
  readFile: (messageId: string, index: number) => call<ArrayBuffer>("chat_file_read", { messageId, index }),
  rename: (chatId: string, title: string) => call<Chat>("chat_rename", { chatId, title }),
  remove: (chatId: string) => call<void>("chat_delete", { chatId }),
  removeMessage: (messageId: string) => call<void>("chat_message_delete", { messageId }),
  clear: (tabId: string) => call<void>("chats_clear", { tabId }),
  /** 對話搬家：把解析好的對話存進分頁 */
  import: (tabId: string, chats: ImportedChat[]) => call<Chat[]>("chats_import", { tabId, chats }),
  /** 這些對話是否已經搬過（同來源同 id）：回傳所在分頁 */
  imported: (origin: string, ids: string[]) => call<{ origin_id: string; tab_id: string; tab_name: string }[]>("chats_imported", { origin, ids }),
  /** 建立對話節點（§2.7）：已經有的略過，回傳建立的節點 */
  addNodes: (tabId: string, items: { chat_id: string; x: number; y: number }[]) => call<Node[]>("chat_nodes_add", { tabId, items }),
  /** 這個分頁裡已經有對話節點的對話 id */
  withNodes: (tabId: string) => call<string[]>("chat_nodes_of", { tabId }),
};

/** 告訴後端目前的介面語言（錯誤訊息跟著切換） */
export const setBackendLang = (lang: string) => call<void>("set_lang", { lang });

/** 知識庫資料夾 */
export const dataDir = {
  path: () => call<string>("data_dir"),
  open: () => call<void>("data_dir_open"),
};

export const transfer = {
  /** 跳出存檔對話框並匯出；取消時回傳 null，否則回傳存檔路徑 */
  exportJson: (suggestedName: string, tabIds: string[] | null = null) => call<string | null>("export_json", { suggestedName, tabIds }),
  /** 跳出開檔對話框並讀取內容；取消時回傳 null，否則回傳 [檔名, 內容] */
  read: () => call<[string, string] | null>("import_read"),
  /** backupPassword：備份當時的密碼（檔案裡有加密分頁時）；currentPassword：目前知識庫的密碼（加入加密分頁而且目前有密碼時） */
  apply: (file: ExportFile, mode: "replace" | "append" | "merge", backupPassword: string | null = null, currentPassword: string | null = null) =>
    call<ImportReport>("import_apply", { file, mode, backupPassword, currentPassword }),
  /** 確認備份當時的密碼（錯誤次數和解鎖共用） */
  checkBackup: (crypto: unknown, password: string) => call<void>("import_check_backup", { crypto, password }),
  /** 確認目前知識庫的密碼 */
  checkCurrent: (password: string) => call<void>("import_check_current", { password }),
};

/** AI 用量統計（本機的 usage.json，不在知識庫裡） */
export const aiUsage = {
  load: () => call<UsageFile>("usage_load"),
  clear: () => call<void>("usage_clear"),
};

/** 對話搬家的匯出檔（和文件分析共用選檔代號；大小上限比較大） */
export const chatExport = {
  pick: () => call<PickedFile | null>("chat_export_pick"),
  read: (token: string) => call<ArrayBuffer>("chat_export_read", { token }),
  /** 打開大檔：後端切出每段對話的位置（zip 先解到暫存檔）；onProgress 回報 0～1 */
  open(token: string, onProgress: (p: number) => void) {
    const ch = new Channel<number>();
    ch.onmessage = onProgress;
    return call<{ session: string; count: number; entry: string }>("chat_export_open", { token, onProgress: ch });
  },
  /** 第 start 段起的 count 段（JSON 陣列的文字） */
  items: (session: string, start: number, count: number) => call<string>("chat_export_items", { session, start, count }),
  close: (session: string) => call<void>("chat_export_close", { session }),
};

/** 要分析的文件：只能讀使用者選的或拖進來的檔案 */
/** 自動整理檔案：排程時間到了，重新取得之前選過的資料夾或檔案的代號 */
export const organize = {
  /** 圖片也列入（交給看圖的模型） */
  scan: (folder: string, exclude: string[]) => call<KbFolderScan>("organize_scan", { folder, exclude, images: true }),
  files: (paths: string[]) => call<PickedFile[]>("organize_files", { paths, images: true }),
};

export const docs = {
  pick: () => call<PickedFile | null>("doc_pick"),
  fromDrop: (path: string) => call<PickedFile>("doc_from_drop", { path }),
  read: (token: string) => call<ArrayBuffer>("doc_read", { token }),
};

/** 知識庫裡的來源檔案：依來源 id 讀取或開啟 */
export const sources = {
  read: (id: string) => call<ArrayBuffer>("source_read", { id }),
  open: (id: string) => call<void>("source_open", { id }),
};

export const citations = {
  list: (tabId: string) => call<Citation[]>("citations_list", { tabId }),
};

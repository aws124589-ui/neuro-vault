//! 文件分析與來源檔案的存取。
//!
//! 前端不能指定任意路徑讀檔：
//! - 分析新文件：只能讀使用者在檔案對話框選的、或拖進視窗的檔案（以代號存取）。
//! - 開啟既有來源：只能依知識庫裡的來源 id 讀取。

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::{Connection, OptionalExtension};
use serde::Serialize;
use tauri::ipc::Response;
use tauri::State;

use crate::commands::{Vault, VaultState};
use crate::store::attachments::{self, Source};
use crate::store::transfer::{self, Citation};
use crate::store::{new_id, Error, Result};

/// 單一檔案的大小上限（和舊版相同）。
const MAX_BYTES: u64 = 30 * 1024 * 1024;

/// 文件分析支援的副檔名。
pub const DOC_EXTS: [&str; 16] = ["txt", "md", "markdown", "csv", "json", "log", "html", "htm", "docx", "pptx", "xlsx", "pdf", "png", "jpg", "jpeg", "webp"];

/// 使用者選取或拖進來的檔案。
#[derive(Default)]
pub struct Picked {
    tokens: Mutex<HashMap<String, PathBuf>>,
    dropped: Mutex<HashSet<PathBuf>>,
}

impl Picked {
    /// 由視窗的拖放事件呼叫：記下使用者真的拖進來的路徑。
    pub fn add_dropped(&self, paths: &[PathBuf]) {
        if let Ok(mut d) = self.dropped.lock() {
            d.clear();
            d.extend(paths.iter().cloned());
        }
    }

    pub(crate) fn register(&self, path: PathBuf) -> Result<PickedFile> {
        let meta = std::fs::metadata(&path).map_err(|e| Error::Invalid(trf!("無法讀取檔案：{e}", "Can't read the file: {e}")))?;
        let token = new_id();
        let info = PickedFile {
            token: token.clone(),
            name: path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
            path: path.display().to_string(),
            size: meta.len(),
            modified: meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0),
        };
        self.tokens.lock().map_err(|_| Error::Invalid(tr!("內部錯誤", "Internal error").into()))?.insert(token, path);
        Ok(info)
    }
}

impl Picked {
    /// 代號對應的路徑（只有使用者選過的檔案才有）
    pub(crate) fn path_of(&self, token: &str) -> Result<PathBuf> {
        self.tokens.lock().ok().and_then(|m| m.get(token).cloned()).ok_or(Error::NotFound(tr!("選擇的檔案", "Selected file")))
    }
}

#[derive(Serialize)]
pub struct PickedFile {
    token: String,
    name: String,
    path: String,
    size: u64,
    /// 修改時間（Unix 毫秒；讀不到時是 0）：自動整理檔案判斷「改過沒」用
    modified: i64,
}

fn read_limited(path: &Path) -> Result<Vec<u8>> {
    read_max(path, MAX_BYTES)
}

fn read_max(path: &Path, max: u64) -> Result<Vec<u8>> {
    let size = std::fs::metadata(path).map_err(|e| Error::Invalid(trf!("找不到檔案：{e}", "File not found: {e}")))?.len();
    if size > max {
        return Err(Error::Invalid(trf!("檔案超過 {} MB 上限（目前 {:.1} MB）", "The file exceeds the {} MB limit ({:.1} MB)", max / 1024 / 1024, size as f64 / 1048576.0)));
    }
    std::fs::read(path).map_err(|e| Error::Invalid(trf!("無法讀取檔案：{e}", "Can't read the file: {e}")))
}

/// 跳出檔案對話框選擇要分析的文件；取消時回傳 None。
#[tauri::command]
pub async fn doc_pick(app: tauri::AppHandle, picked: State<'_, Picked>) -> Result<Option<PickedFile>> {
    use tauri_plugin_dialog::DialogExt;
    let Some(p) = app.dialog().file().add_filter(tr!("文件", "Documents"), &DOC_EXTS).blocking_pick_file() else {
        return Ok(None);
    };
    let path = p.into_path().map_err(|e| Error::Invalid(trf!("無法使用這個檔案：{e}", "Can't use this file: {e}")))?;
    picked.register(path).map(Some)
}

/// 拖進視窗的檔案：只接受剛剛真的被拖進來的路徑。
#[tauri::command]
pub fn doc_from_drop(picked: State<Picked>, path: String) -> Result<PickedFile> {
    let p = PathBuf::from(&path);
    let ok = picked.dropped.lock().map(|d| d.contains(&p)).unwrap_or(false);
    if !ok {
        return Err(Error::Invalid(tr!("只能分析拖進視窗或用對話框選擇的檔案", "Only files dragged into the window or chosen in the dialog can be analyzed").into()));
    }
    picked.register(p)
}

/// 讀取選好的檔案內容（原始位元組，前端收到 ArrayBuffer）。
#[tauri::command]
pub fn doc_read(picked: State<Picked>, token: String) -> Result<Response> {
    Ok(Response::new(read_limited(&picked.path_of(&token)?)?))
}

/// 對話搬家：其他 AI 的匯出檔可能很大（ChatGPT 的 conversations.json 常有上百 MB）
const CHAT_EXPORT_MAX: u64 = 500 * 1024 * 1024;
const CHAT_EXPORT_EXTS: [&str; 5] = ["zip", "json", "txt", "md", "markdown"];

/// 對話搬家：選擇匯出檔（zip、json）或文字檔；取消時回傳 None。
#[tauri::command]
pub async fn chat_export_pick(app: tauri::AppHandle, picked: State<'_, Picked>) -> Result<Option<PickedFile>> {
    use tauri_plugin_dialog::DialogExt;
    let Some(p) = app.dialog().file().add_filter(tr!("對話匯出檔", "Chat exports"), &CHAT_EXPORT_EXTS).blocking_pick_file() else {
        return Ok(None);
    };
    let path = p.into_path().map_err(|e| Error::Invalid(trf!("無法使用這個檔案：{e}", "Can't use this file: {e}")))?;
    picked.register(path).map(Some)
}

/// 對話搬家：讀取選好的匯出檔（上限比文件分析大）
#[tauri::command]
pub fn chat_export_read(picked: State<Picked>, token: String) -> Result<Response> {
    let path = picked.tokens.lock().ok().and_then(|m| m.get(&token).cloned()).ok_or(Error::NotFound(tr!("選擇的檔案", "Selected file")))?;
    Ok(Response::new(read_max(&path, CHAT_EXPORT_MAX)?))
}

/// 對話搬家：打開選好的匯出檔（zip 或 json），切出每段對話的位置；on_progress 回報 0～1
#[tauri::command]
pub async fn chat_export_open(
    app: tauri::AppHandle,
    picked: State<'_, Picked>,
    exports: State<'_, std::sync::Arc<crate::chat_export::Exports>>,
    token: String,
    on_progress: tauri::ipc::Channel<f64>,
) -> Result<crate::chat_export::Opened> {
    let path = picked.tokens.lock().ok().and_then(|m| m.get(&token).cloned()).ok_or(Error::NotFound(tr!("選擇的檔案", "Selected file")))?;
    let tmp = crate::paths::cache(&app).map_err(|_| Error::Invalid(tr!("找不到暫存資料夾", "Can't find the cache folder").into()))?.join("chat-export");
    let ex = exports.inner().clone();
    tokio::task::spawn_blocking(move || ex.open(Path::new(&path), &tmp, |p| { let _ = on_progress.send(p); }))
        .await
        .map_err(|e| Error::Invalid(trf!("讀取失敗：{e}", "Reading failed: {e}")))?
}

/// 對話搬家：拿第 start 段起的 count 段（JSON 陣列的文字）
#[tauri::command]
pub fn chat_export_items(exports: State<'_, std::sync::Arc<crate::chat_export::Exports>>, session: String, start: usize, count: usize) -> Result<String> {
    exports.items(&session, start, count)
}

#[tauri::command]
pub fn chat_export_close(exports: State<'_, std::sync::Arc<crate::chat_export::Exports>>, session: String) {
    exports.close(&session);
}

/// 讀取對話訊息附上的檔案（重新打開對話時用）。只能讀知識庫裡記錄的路徑，前端不能指定路徑。
#[tauri::command]
pub fn chat_file_read(v: State<Vault>, message_id: String, index: usize) -> Result<Response> {
    let path = {
        let s = v.0.lock().map_err(|_| Error::Invalid(tr!("知識庫連線異常", "Lost the connection to the vault").into()))?;
        match crate::store::chats::file_path(s.mem(), &message_id, index) {
            Ok(p) => p,
            Err(_) => crate::store::chats::file_path(s.main(), &message_id, index)?,
        }
    };
    Ok(Response::new(read_limited(Path::new(&path))?))
}

/// 在主資料庫或解鎖中的記憶體資料庫裡找來源。
fn find_source(s: &VaultState, id: &str) -> Result<Source> {
    for c in [s.mem(), s.main()] {
        if let Some(src) = c
            .query_row("SELECT id FROM sources WHERE id = ?1", [id], |r| r.get::<_, String>(0))
            .optional()?
        {
            return attachments::get_source(c, &src);
        }
    }
    Err(Error::NotFound(tr!("來源", "Source")))
}

fn source_path(src: &Source) -> Result<PathBuf> {
    if src.kind != "file" {
        return Err(Error::Invalid(tr!("這個來源不是本機檔案", "This source isn't a local file").into()));
    }
    let uri = src.uri.clone().ok_or_else(|| Error::Invalid(trf!("「{}」還沒有指定檔案位置", "No file location set for “{}”", src.title)))?;
    Ok(PathBuf::from(uri))
}

/// 讀取來源檔案（內建的 PDF 檢視器用）。
#[tauri::command]
pub fn source_read(v: State<Vault>, id: String) -> Result<Response> {
    let path = {
        let s = v.0.lock().map_err(|_| Error::Invalid(tr!("知識庫連線異常", "Lost the connection to the vault").into()))?;
        source_path(&find_source(&s, &id)?)?
    };
    crate::store::attachments::ensure_exists(&path.display().to_string())?;
    Ok(Response::new(read_limited(&path)?))
}

/// 用系統預設的程式開啟來源（非 PDF 的檔案或網址）。
#[tauri::command]
pub fn source_open(app: tauri::AppHandle, v: State<Vault>, id: String) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    let src = {
        let s = v.0.lock().map_err(|_| Error::Invalid(tr!("知識庫連線異常", "Lost the connection to the vault").into()))?;
        find_source(&s, &id)?
    };
    let res = if src.kind == "url" {
        app.opener().open_url(src.uri.clone().unwrap_or_default(), None::<&str>)
    } else {
        let p = source_path(&src)?.display().to_string();
        crate::store::attachments::ensure_exists(&p)?;
        app.opener().open_path(p, None::<&str>)
    };
    res.map_err(|e| Error::Invalid(trf!("無法開啟：{e}", "Can't open: {e}")))
}

fn conn_for<'a>(s: &'a VaultState, tab_id: &str) -> &'a Connection {
    s.tab_conn(tab_id)
}

/// 分頁的全部出處。
#[tauri::command]
pub fn citations_list(v: State<Vault>, tab_id: String) -> Result<Vec<Citation>> {
    let s = v.0.lock().map_err(|_| Error::Invalid(tr!("知識庫連線異常", "Lost the connection to the vault").into()))?;
    transfer::citations_of_tab(conn_for(&s, &tab_id), &tab_id)
}

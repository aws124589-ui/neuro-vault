//! 個人知識庫（RAG 檢索增強）的指令：寫入、列出、刪除、建立索引、搜尋。
//! 資料都在主資料庫；受密碼保護的分頁不能寫入（docs/data-format.md §2.9）。
//! 嵌入向量的請求在 ai 模組（開發原則 2）。

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{Manager, State};

use crate::ai::{self, AiConfig, Running};
use crate::commands::{state, Vault};
use crate::doc_commands::{Picked, PickedFile, DOC_EXTS};
use crate::store::kb::{self, KbEntry, KbHit, KbRow};
use crate::store::{nodes, tabs, Error, Result};

/// 一次送給嵌入模型幾段
const BATCH: usize = 16;

/// 有些嵌入模型要在文字前加上用途前綴才準（nomic-embed-text 官方說明）。回傳（段落用, 查詢用）。
/// 改了前綴，用這個模型建立的舊向量要重建。
pub fn embed_prefix(model: &str) -> (&'static str, &'static str) {
    if model.to_ascii_lowercase().contains("nomic-embed") {
        ("search_document: ", "search_query: ")
    } else {
        ("", "")
    }
}

/// 個人知識庫能匯入的檔案（要有文字；圖片與掃描版 PDF 請用文件分析）
pub const KB_EXTS: [&str; 12] = ["txt", "md", "markdown", "csv", "json", "log", "html", "htm", "docx", "pptx", "xlsx", "pdf"];
/// 匯入資料夾時最多幾個檔案、往下找幾層
const FOLDER_MAX: usize = 1000;
const FOLDER_DEPTH: usize = 12;
/// 同步資料夾最多幾個檔案
const SYNC_MAX: usize = 5000;

fn kb_ext(p: &Path) -> bool {
    p.extension().and_then(|e| e.to_str()).is_some_and(|e| KB_EXTS.contains(&e.to_ascii_lowercase().as_str()))
}

/// images：圖片也算（自動整理檔案用，交給看圖的模型；個人知識庫只收有文字的）
fn ok_ext(p: &Path, images: bool) -> bool {
    if images {
        p.extension().and_then(|e| e.to_str()).is_some_and(|e| DOC_EXTS.contains(&e.to_ascii_lowercase().as_str()))
    } else {
        kb_ext(p)
    }
}

/// 對話框一開始在哪個資料夾（同步資料夾）；不存在時不指定
fn start_dir(start: &Option<String>) -> Option<PathBuf> {
    start.as_ref().map(PathBuf::from).filter(|p| p.is_dir())
}

/// 檔案的（修改時間毫秒, 大小）
fn stamp(p: &Path) -> Option<(i64, i64)> {
    let m = std::fs::metadata(p).ok()?;
    let t = m.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as i64;
    Some((t, m.len() as i64))
}

/// 路徑在資料夾底下（Windows 不分大小寫、斜線方向）
fn under(path: &str, dir: &str) -> bool {
    let norm = |s: &str| s.replace('\\', "/").trim_end_matches('/').to_lowercase();
    let (p, d) = (norm(path), norm(dir));
    !d.is_empty() && p.starts_with(&format!("{d}/"))
}

/// 選擇要匯入的檔案（可以多選）；取消時回傳空清單。start：對話框一開始在哪個資料夾；images：圖片也可以選（自動整理檔案）
#[tauri::command]
pub async fn kb_pick_files(app: tauri::AppHandle, picked: State<'_, Picked>, start: Option<String>, images: Option<bool>) -> Result<Vec<PickedFile>> {
    use tauri_plugin_dialog::DialogExt;
    let exts: &[&str] = if images.unwrap_or(false) { &DOC_EXTS } else { &KB_EXTS };
    let mut d = app.dialog().file().add_filter(tr!("文件", "Documents"), exts);
    if let Some(dir) = start_dir(&start) {
        d = d.set_directory(dir);
    }
    let Some(list) = d.blocking_pick_files() else {
        return Ok(Vec::new());
    };
    let mut out = Vec::new();
    for p in list {
        if let Ok(path) = p.into_path() {
            out.push(picked.register(path)?);
        }
    }
    Ok(out)
}

#[derive(Serialize)]
pub struct FolderScan {
    folder: String,
    files: Vec<PickedFile>,
    /// 格式不支援、略過的檔案數
    unsupported: usize,
    /// 超過上限，後面的沒有列入
    more: bool,
}

/// 同步資料夾的排除規則（設定 kb.exclude，一行一條，不分大小寫）：
/// - `drafts/`：名稱是 drafts 的資料夾（在哪一層都算）；`a/b/` 這種有斜線的是從同步資料夾算起的路徑
/// - `*.log`、`草稿*`：萬用字元 `*`（任意字）與 `?`（一個字），比對檔名；有斜線時比對從同步資料夾算起的路徑
/// - 其他：檔名或資料夾名稱完全相同；有斜線時是從同步資料夾算起的路徑（含底下的檔案）
/// `#` 開頭的是註解。
pub struct Exclude {
    root: String,
    pats: Vec<String>,
}

fn norm(s: &str) -> String {
    s.replace('\\', "/").trim_end_matches('/').to_lowercase()
}

/// 只有 * 與 ? 的萬用字元比對
fn glob(p: &[char], s: &[char]) -> bool {
    match p.first() {
        None => s.is_empty(),
        Some('*') => (0..=s.len()).any(|i| glob(&p[1..], &s[i..])),
        Some('?') => !s.is_empty() && glob(&p[1..], &s[1..]),
        Some(c) => s.first() == Some(c) && glob(&p[1..], &s[1..]),
    }
}

/// rel：從同步資料夾算起的路徑（小寫、斜線），is_dir：是不是資料夾
pub fn excluded(rel: &str, is_dir: bool, pats: &[String]) -> bool {
    let parts: Vec<&str> = rel.split('/').collect();
    let name = parts.last().copied().unwrap_or("");
    // 檔案的話，只有上層是資料夾；資料夾的話，自己也是
    let dirs = if is_dir { &parts[..] } else { &parts[..parts.len().saturating_sub(1)] };
    pats.iter().any(|raw| {
        let p = raw.trim().replace('\\', "/").to_lowercase();
        if p.is_empty() || p.starts_with('#') {
            return false;
        }
        if let Some(d) = p.strip_suffix('/') {
            let d = d.trim_start_matches('/');
            return if d.contains('/') { dirs.join("/").starts_with(d) && (dirs.join("/") == d || dirs.join("/").starts_with(&format!("{d}/"))) } else { dirs.contains(&d) };
        }
        let p = p.trim_start_matches('/');
        if p.contains('*') || p.contains('?') {
            let pc: Vec<char> = p.chars().collect();
            let target = if p.contains('/') { rel } else { name };
            return !is_dir && glob(&pc, &target.chars().collect::<Vec<_>>());
        }
        if p.contains('/') {
            rel == p || rel.starts_with(&format!("{p}/"))
        } else {
            name == p || dirs.contains(&p)
        }
    })
}

impl Exclude {
    pub fn new(root: &Path, pats: &[String]) -> Self {
        Exclude { root: norm(&root.display().to_string()), pats: pats.iter().take(100).map(|s| s.chars().take(200).collect()).collect() }
    }
    fn none() -> Self {
        Exclude { root: String::new(), pats: Vec::new() }
    }
    pub fn hit(&self, path: &Path, is_dir: bool) -> bool {
        if self.pats.is_empty() {
            return false;
        }
        let full = norm(&path.display().to_string());
        let Some(rel) = full.strip_prefix(&format!("{}/", self.root)) else { return false };
        excluded(rel, is_dir, &self.pats)
    }
}

/// 找出資料夾（含子資料夾）裡能匯入的檔案，最多 max 個。略過隱藏的資料夾、捷徑（避免繞圈）與排除規則符合的。
fn scan(dir: &Path, depth: usize, max: usize, ex: &Exclude, images: bool, files: &mut Vec<PathBuf>, unsupported: &mut usize, more: &mut bool) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let mut entries: Vec<_> = rd.filter_map(|e| e.ok()).collect();
    entries.sort_by_key(|e| e.file_name());
    for e in entries {
        let Ok(ft) = e.file_type() else { continue };
        let p = e.path();
        if ft.is_symlink() || e.file_name().to_string_lossy().starts_with('.') || ex.hit(&p, ft.is_dir()) {
            continue;
        }
        if ft.is_dir() {
            if depth < FOLDER_DEPTH {
                scan(&p, depth + 1, max, ex, images, files, unsupported, more);
            }
        } else if !ok_ext(&p, images) {
            *unsupported += 1;
        } else if files.len() >= max {
            *more = true;
        } else {
            files.push(p);
        }
    }
}

/// 在背景執行緒掃描資料夾：（檔案, 格式不支援的數量, 是否超過上限）
async fn scan_dir(dir: PathBuf, max: usize, ex: Exclude, images: bool) -> Result<(Vec<PathBuf>, usize, bool)> {
    tokio::task::spawn_blocking(move || {
        let (mut paths, mut unsupported, mut more) = (Vec::new(), 0, false);
        scan(&dir, 0, max, &ex, images, &mut paths, &mut unsupported, &mut more);
        (paths, unsupported, more)
    })
    .await
    .map_err(|e| Error::Invalid(e.to_string()))
}

/// 自動整理檔案：重新掃描使用者之前選過的資料夾（排程時間到了才執行，選檔時拿到的代號已經失效）。
/// 和選資料夾一樣只列出支援的格式、最多 FOLDER_MAX 個；資料夾不在時回報錯誤。
#[tauri::command]
pub async fn organize_scan(picked: State<'_, Picked>, folder: String, exclude: Option<Vec<String>>, images: Option<bool>) -> Result<FolderScan> {
    let dir = PathBuf::from(folder.trim());
    if folder.trim().is_empty() || !dir.is_dir() {
        return Err(Error::Invalid(trf!("找不到資料夾「{}」（外接硬碟沒接上，或資料夾被移走了？）", "Folder “{}” not found (is the external drive connected, or was it moved?)", dir.display())));
    }
    let pats = exclude.unwrap_or_default();
    let (paths, unsupported, more) = scan_dir(dir.clone(), FOLDER_MAX, Exclude::new(&dir, &pats), images.unwrap_or(false)).await?;
    let files = paths.into_iter().filter_map(|p| picked.register(p).ok()).collect();
    Ok(FolderScan { folder: dir.display().to_string(), files, unsupported, more })
}

/// 自動整理檔案：重新取得使用者之前選過的檔案的代號（排程用）。找不到或格式不支援的略過。
#[tauri::command]
pub fn organize_files(picked: State<Picked>, paths: Vec<String>, images: Option<bool>) -> Vec<PickedFile> {
    let images = images.unwrap_or(false);
    paths.into_iter().map(PathBuf::from).filter(|p| p.is_file() && ok_ext(p, images)).filter_map(|p| picked.register(p).ok()).collect()
}

/// 選擇要匯入的資料夾；取消時回傳 None
#[tauri::command]
pub async fn kb_pick_folder(app: tauri::AppHandle, picked: State<'_, Picked>, start: Option<String>, images: Option<bool>) -> Result<Option<FolderScan>> {
    use tauri_plugin_dialog::DialogExt;
    let mut d = app.dialog().file();
    if let Some(dir) = start_dir(&start) {
        d = d.set_directory(dir);
    }
    let Some(p) = d.blocking_pick_folder() else {
        return Ok(None);
    };
    let dir = p.into_path().map_err(|e| Error::Invalid(trf!("無法使用這個資料夾：{e}", "Can't use this folder: {e}")))?;
    let (paths, unsupported, more) = scan_dir(dir.clone(), FOLDER_MAX, Exclude::none(), images.unwrap_or(false)).await?;
    let files = paths.into_iter().filter_map(|p| picked.register(p).ok()).collect();
    Ok(Some(FolderScan { folder: dir.display().to_string(), files, unsupported, more }))
}

/// 匯入一個選好的檔案：body 是前端抽出的文字。同一個路徑只有一筆，重新匯入就更新。也記下檔案的修改時間與大小（同步用）。
#[tauri::command]
pub fn kb_add_file(v: State<Vault>, picked: State<Picked>, token: String, body: String) -> Result<KbEntry> {
    let path = picked.path_of(&token)?;
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let uri = path.display().to_string();
    let s = state(&v)?;
    let e = kb::upsert_file(s.main(), &uri, &name, &body)?;
    if let Some((t, n)) = stamp(&path) {
        kb::record_file(s.main(), &uri, t, n)?;
    }
    Ok(e)
}

/// 同步時略過的檔案（沒有文字等）：記下狀態，檔案沒改就不再重試
#[tauri::command]
pub fn kb_skip_file(v: State<Vault>, picked: State<Picked>, token: String) -> Result<()> {
    let path = picked.path_of(&token)?;
    match stamp(&path) {
        Some((t, n)) => kb::record_file(state(&v)?.main(), &path.display().to_string(), t, n),
        None => Ok(()),
    }
}

/// 選擇同步資料夾；取消時回傳 None
#[tauri::command]
pub async fn kb_pick_sync_folder(app: tauri::AppHandle, start: Option<String>) -> Result<Option<String>> {
    use tauri_plugin_dialog::DialogExt;
    let mut d = app.dialog().file();
    if let Some(dir) = start_dir(&start) {
        d = d.set_directory(dir);
    }
    Ok(d.blocking_pick_folder().and_then(|p| p.into_path().ok()).map(|p| p.display().to_string()))
}

#[derive(Serialize)]
pub struct SyncScan {
    /// 新的或改過的檔案（要匯入）
    files: Vec<PickedFile>,
    /// 檔案已經不在的條目（要移除）
    removed: Vec<String>,
    unchanged: usize,
    unsupported: usize,
    more: bool,
}

/// 掃描同步資料夾：和上次匯入時的修改時間、大小比對，列出新的或改過的檔案，以及檔案已經不在的條目。
/// 從清單手動刪掉、檔案沒改過的不會再列入。資料夾不在（例如外接硬碟沒接上）時回報錯誤，不移除任何條目。
#[tauri::command]
pub async fn kb_sync_scan(app: tauri::AppHandle, picked: State<'_, Picked>, folder: String, exclude: Option<Vec<String>>) -> Result<SyncScan> {
    let dir = PathBuf::from(folder.trim());
    if folder.trim().is_empty() || !dir.is_dir() {
        return Err(Error::Invalid(trf!("找不到同步資料夾「{}」（外接硬碟沒接上，或資料夾被移走了？）", "Sync folder “{}” not found (is the external drive connected, or was it moved?)", dir.display())));
    }
    let pats = exclude.unwrap_or_default();
    let (paths, unsupported, more) = scan_dir(dir.clone(), SYNC_MAX, Exclude::new(&dir, &pats), false).await?;
    let ex = Exclude::new(&dir, &pats);
    let vault = app.state::<Vault>();
    let s = state(&vault)?;
    let mut files = Vec::new();
    let mut unchanged = 0;
    for p in paths {
        let now = stamp(&p);
        if now.is_some() && kb::file_state(s.main(), &p.display().to_string())? == now {
            unchanged += 1;
        } else if let Ok(f) = picked.register(p) {
            files.push(f);
        }
    }
    let root = dir.display().to_string();
    let removed = kb::file_entries(s.main())?
        .into_iter()
        // 檔案不在了，或後來被排除規則排除
        .filter(|(_, uri)| under(uri, &root) && (!Path::new(uri).exists() || ex.hit(Path::new(uri), false)))
        .map(|(id, _)| id)
        .collect();
    Ok(SyncScan { files, removed, unchanged, unsupported, more })
}

/// 管理視窗的問題清單：匯入的檔案已經找不到的條目 id
#[tauri::command]
pub fn kb_missing(v: State<Vault>) -> Result<Vec<String>> {
    Ok(kb::file_entries(state(&v)?.main())?.into_iter().filter(|(_, uri)| !Path::new(uri).is_file()).map(|(id, _)| id).collect())
}

/// 管理視窗的問題清單：同步資料夾裡處理過、但不在知識庫的檔案（匯入時略過的，或從清單手動刪掉的）
#[tauri::command]
pub fn kb_unimported(v: State<Vault>, folder: String, exclude: Option<Vec<String>>) -> Result<Vec<String>> {
    let s = state(&v)?;
    let dir = PathBuf::from(folder.trim());
    if folder.trim().is_empty() {
        return Ok(Vec::new());
    }
    let ex = Exclude::new(&dir, &exclude.unwrap_or_default());
    let root = dir.display().to_string();
    let have: std::collections::HashSet<String> = kb::file_entries(s.main())?.into_iter().map(|(_, u)| u).collect();
    let mut st = s.main().prepare("SELECT uri FROM kb_files ORDER BY uri")?;
    let uris: Vec<String> = st.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
    Ok(uris.into_iter().filter(|u| under(u, &root) && !have.contains(u) && Path::new(u).is_file() && !ex.hit(Path::new(u), false)).collect())
}

/// 管理視窗：重新匯入。只接受個人知識庫記錄過的路徑（條目或同步記錄），而且檔案還在、是能匯入的格式
#[tauri::command]
pub fn kb_reimport(v: State<Vault>, picked: State<Picked>, uris: Vec<String>) -> Result<Vec<PickedFile>> {
    let s = state(&v)?;
    let mut known: std::collections::HashSet<String> = kb::file_entries(s.main())?.into_iter().map(|(_, u)| u).collect();
    let mut st = s.main().prepare("SELECT uri FROM kb_files")?;
    known.extend(st.query_map([], |r| r.get::<_, String>(0))?.filter_map(|x| x.ok()));
    Ok(uris
        .into_iter()
        .filter(|u| known.contains(u))
        .map(PathBuf::from)
        .filter(|p| p.is_file() && kb_ext(p))
        .filter_map(|p| picked.register(p).ok())
        .collect())
}

/// 管理視窗：清掉這些條目的向量（之後再建立索引）
#[tauri::command]
pub fn kb_clear_vectors_for(v: State<Vault>, ids: Vec<String>) -> Result<()> {
    kb::clear_vectors_for(state(&v)?.main(), &ids)
}

/// 同步：移除檔案已經不在的條目（連同記錄）
#[tauri::command]
pub fn kb_sync_remove(v: State<Vault>, ids: Vec<String>) -> Result<usize> {
    kb::remove_files(state(&v)?.main(), &ids)
}

/// 可以從程式裡下載的模型：設定頁推薦的嵌入模型（bge-m3 MIT、nomic-embed-text Apache-2.0），
/// 以及 AI 安裝引導推薦的對話模型（qwen3.5:9b Apache-2.0）
const PULLABLE: [&str; 3] = ["bge-m3", "nomic-embed-text", "qwen3.5:9b"];

/// 用 Ollama 下載推薦的嵌入模型（使用者在設定頁按「下載」才呼叫）。進度從 on_progress 回報；request_id 用來中止（ai_cancel）。
#[tauri::command]
pub async fn kb_pull_model(running: State<'_, Running>, cfg: AiConfig, request_id: String, on_progress: Channel<ai::PullProgress>) -> Result<()> {
    if !PULLABLE.contains(&cfg.model.as_str()) {
        return Err(Error::Invalid(tr!("只能下載推薦的模型", "Only the suggested models can be downloaded").into()));
    }
    let task = tokio::spawn(async move {
        ai::pull(&cfg, |p| {
            let _ = on_progress.send(p);
        })
        .await
    });
    running.insert(request_id.clone(), task.abort_handle());
    let res = task.await;
    running.remove(&request_id);
    match res {
        Ok(r) => r,
        Err(e) if e.is_cancelled() => Err(Error::Invalid(tr!("已中止", "Aborted").into())),
        Err(e) => Err(Error::Invalid(e.to_string())),
    }
}

/// 打開 Ollama 的下載頁（固定網址）
#[tauri::command]
pub fn kb_open_ollama_site(app: tauri::AppHandle) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    app.opener().open_url("https://ollama.com/download", None::<&str>).map_err(|e| Error::Invalid(trf!("無法開啟：{e}", "Can't open: {e}")))
}

/// 用系統預設的程式開啟匯入的檔案（只開個人知識庫記錄的路徑，而且是能匯入的格式）
#[tauri::command]
pub fn kb_open_file(app: tauri::AppHandle, v: State<Vault>, id: String) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    let e = kb::get(state(&v)?.main(), &id)?.ok_or(Error::NotFound(tr!("個人知識庫的條目", "Knowledge base entry")))?;
    let path = PathBuf::from(e.source_uri.filter(|_| e.source_kind == "file").unwrap_or_default());
    if !kb_ext(&path) || !path.is_file() {
        return Err(Error::Invalid(trf!("找不到檔案：{}", "File not found: {}", path.display())));
    }
    app.opener().open_path(path.display().to_string(), None::<&str>).map_err(|e| Error::Invalid(trf!("無法開啟：{e}", "Can't open: {e}")))
}

/// 設定頁的清單（每筆有幾段、幾段已經用 model 建好索引）
#[tauri::command]
pub fn kb_rows(v: State<Vault>, model: String) -> Result<Vec<KbRow>> {
    kb::rows(state(&v)?.main(), &model)
}

/// 把節點的標題與內文寫進個人知識庫（同一個節點只有一筆，重新寫入就更新）。label 是節點編號，只用來顯示。
#[tauri::command]
pub fn kb_add_node(v: State<Vault>, tab_id: String, node_id: String, label: String) -> Result<KbEntry> {
    let s = state(&v)?;
    // 受密碼保護的分頁（不論現在有沒有解鎖）一律不能寫：寫進來就是明文副本
    if tabs::get(s.main(), &tab_id)?.locked {
        return Err(Error::Invalid(tr!("受密碼保護的分頁不能寫入個人知識庫", "Password-protected tabs can't be saved to the personal knowledge base").into()));
    }
    let n = nodes::get(s.main(), &node_id)?;
    if n.tab_id != tab_id {
        return Err(Error::Invalid(tr!("找不到這個節點", "Node not found").into()));
    }
    if n.kind == "file" {
        return Err(Error::Invalid(tr!("文件節點的內容是檔案本身，請到「設定 → 個人知識庫」用「匯入檔案」加入", "A file node's content is the file itself; add it with “Import files” in Settings → Personal knowledge base").into()));
    }
    kb::upsert_node(s.main(), &tab_id, &node_id, &label, &n.title, &n.body)
}

/// 設定了同步資料夾時：把節點寫成檔案放進同步資料夾的 nodes 子資料夾（md／txt／json），同時記進個人知識庫（記下來源節點）。
/// 同一個節點只有一個檔案；標題改了就改檔名。分頁受保護時不能寫（寫出去就是明文）。
#[tauri::command]
pub fn kb_write_node_file(v: State<Vault>, tab_id: String, node_id: String, label: String, folder: String, format: String) -> Result<KbEntry> {
    let s = state(&v)?;
    if tabs::get(s.main(), &tab_id)?.locked {
        return Err(Error::Invalid(tr!("受密碼保護的分頁不能寫入個人知識庫", "Password-protected tabs can't be saved to the personal knowledge base").into()));
    }
    let n = nodes::get(s.main(), &node_id)?;
    if n.tab_id != tab_id || n.kind == "file" {
        return Err(Error::Invalid(tr!("這個節點不能寫成檔案", "This node can't be saved as a file").into()));
    }
    if n.title.trim().is_empty() && n.body.trim().is_empty() {
        return Err(Error::Invalid(tr!("節點是空的，沒有內容可以寫入", "This node is empty; there is nothing to save").into()));
    }
    let ext = if kb::NOTE_EXTS.contains(&format.as_str()) { format.as_str() } else { "md" };
    let root = PathBuf::from(folder.trim());
    if folder.trim().is_empty() || !root.is_dir() {
        return Err(Error::Invalid(trf!("找不到同步資料夾「{}」", "Sync folder “{}” not found", root.display())));
    }
    let dir = root.join(kb::NODE_DIR);
    std::fs::create_dir_all(&dir).map_err(|e| Error::Invalid(trf!("無法建立資料夾：{e}", "Can't create the folder: {e}")))?;
    let old: Option<PathBuf> = s
        .main()
        .query_row("SELECT source_uri FROM kb_entries WHERE source_node_id = ?1 AND source_kind = 'file'", [&node_id], |r| r.get::<_, Option<String>>(0))
        .ok()
        .flatten()
        .map(PathBuf::from);
    let base = kb::safe_name(if n.title.trim().is_empty() { &label } else { &n.title });
    let mut path = dir.join(format!("{base} ({label}).{ext}"));
    // 別的節點已經用了這個檔名（例如不同分頁的同名節點）：加上節點 id 的前幾碼
    if path.exists() && old.as_ref() != Some(&path) {
        path = dir.join(format!("{base} ({label}-{}).{ext}", &node_id[..node_id.len().min(4)]));
    }
    let (text, body) = kb::note_file(ext, &n.title, &n.body, &label);
    std::fs::write(&path, text).map_err(|e| Error::Invalid(trf!("無法寫入檔案：{e}", "Can't write the file: {e}")))?;
    // 標題或格式改了：刪掉這個節點之前寫出去的檔案（只刪 nodes 子資料夾裡我們自己寫的）
    if let Some(o) = old.filter(|o| o != &path && o.parent() == Some(dir.as_path()) && o.is_file()) {
        let _ = std::fs::remove_file(&o);
    }
    let uri = path.display().to_string();
    let e = kb::upsert_node_file(s.main(), &tab_id, &node_id, &label, &n.title, &uri, &body)?;
    if let Some((t, sz)) = stamp(&path) {
        kb::record_file(s.main(), &uri, t, sz)?;
    }
    Ok(e)
}

/// 分頁加密時：刪掉從它寫出去的筆記檔（只刪 nodes 子資料夾裡的），不留明文
pub fn remove_node_files(uris: &[String]) {
    for u in uris {
        let p = Path::new(u);
        if p.parent().and_then(|d| d.file_name()).is_some_and(|n| n == kb::NODE_DIR) && p.is_file() {
            let _ = std::fs::remove_file(p);
        }
    }
}

#[tauri::command]
pub fn kb_delete(v: State<Vault>, ids: Vec<String>) -> Result<usize> {
    kb::delete(state(&v)?.main(), &ids)
}

/// 從這個分頁寫入了幾筆（分頁加密前提醒）
#[tauri::command]
pub fn kb_count_tab(v: State<Vault>, tab_id: String) -> Result<i64> {
    kb::count_from_tab(state(&v)?.main(), &tab_id)
}

/// 重新建立索引：清掉全部向量（之後再呼叫 kb_index）
#[tauri::command]
pub fn kb_clear_vectors(v: State<Vault>) -> Result<()> {
    kb::clear_vectors(state(&v)?.main())
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct Progress {
    pub done: usize,
    pub total: usize,
}

/// 建立索引：把還沒有 cfg.model 向量的段落送給嵌入模型，每批完成就從 on_progress 回報。request_id 用來中止（ai_cancel）。
#[tauri::command]
pub async fn kb_index(app: tauri::AppHandle, running: State<'_, Running>, cfg: AiConfig, request_id: Option<String>, on_progress: Channel<Progress>) -> Result<Progress> {
    let app2 = app.clone();
    let task = tokio::spawn(async move {
        let vault = app2.state::<Vault>();
        let total = kb::pending_count(state(&vault)?.main(), &cfg.model)? as usize;
        let mut p = Progress { done: 0, total };
        let _ = on_progress.send(p);
        // 段落在建索引時被改掉，會重新排進待處理；設上限避免無窮迴圈
        for _ in 0..(total / BATCH + 1) * 2 + 4 {
            let batch = kb::pending(state(&vault)?.main(), &cfg.model, BATCH)?;
            if batch.is_empty() {
                break;
            }
            let (doc, _) = embed_prefix(&cfg.model);
            let texts: Vec<String> = batch.iter().map(|b| format!("{doc}{}", b.text)).collect();
            let vecs = ai::embed(&cfg, &texts).await?;
            let items: Vec<_> = batch.into_iter().zip(vecs).collect();
            kb::set_vectors(state(&vault)?.main(), &cfg.model, &items)?;
            p.done = (p.done + items.len()).min(total);
            let _ = on_progress.send(p);
        }
        Ok::<_, Error>(p)
    });
    if let Some(id) = &request_id {
        running.insert(id.clone(), task.abort_handle());
    }
    let res = task.await;
    if let Some(id) = &request_id {
        running.remove(id);
    }
    match res {
        Ok(r) => r,
        Err(e) if e.is_cancelled() => Err(Error::Invalid(tr!("已中止", "Aborted").into())),
        Err(e) => Err(Error::Invalid(trf!("建立索引失敗：{e}", "Indexing failed: {e}"))),
    }
}

/// 用一段文字搜尋個人知識庫：先轉成向量，再找最相關的 k 段（每個條目最多 per_entry 段，預設 1）
#[tauri::command]
pub async fn kb_query(app: tauri::AppHandle, cfg: AiConfig, text: String, k: usize, per_entry: Option<usize>) -> Result<Vec<KbHit>> {
    let (_, query) = embed_prefix(&cfg.model);
    let q = ai::embed(&cfg, &[format!("{query}{text}")]).await?.pop().unwrap_or_default();
    let vault = app.state::<Vault>();
    let s = state(&vault)?;
    kb::search(s.main(), &cfg.model, &q, k.clamp(1, 100), per_entry.unwrap_or(1).clamp(1, 5))
}

#[cfg(test)]
mod tests {
    use super::embed_prefix;

    #[test]
    fn exclusion_rules() {
        use super::excluded;
        let p = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        // 資料夾名稱（在哪一層都算）
        assert!(excluded("drafts/a.md", false, &p(&["drafts/"])));
        assert!(excluded("x/drafts/a.md", false, &p(&["Drafts/"])));
        assert!(excluded("x/drafts", true, &p(&["drafts/"])));
        assert!(!excluded("drafts.md", false, &p(&["drafts/"])));
        // 有斜線的資料夾路徑：從同步資料夾算起
        assert!(excluded("a/b/c.md", false, &p(&["a/b/"])));
        assert!(!excluded("x/a/b/c.md", false, &p(&["a/b/"])));
        // 萬用字元比對檔名
        assert!(excluded("x/y.log", false, &p(&["*.log"])));
        assert!(excluded("草稿1.md", false, &p(&["草稿*"])));
        assert!(!excluded("x/y.md", false, &p(&["*.log"])));
        assert!(excluded("notes/2024-01.md", false, &p(&["notes/2024-*"])));
        // 完全相同的檔名或路徑；註解與空行略過
        assert!(excluded("x/secret.md", false, &p(&["secret.md"])));
        assert!(excluded("a/b/c.md", false, &p(&["a/b"])));
        assert!(!excluded("a.md", false, &p(&["# a.md", ""])));
    }

    #[test]
    fn paths_under_a_folder() {
        assert!(super::under("C:\\KB\\a.md", "c:/kb"));
        assert!(super::under("C:\\KB\\sub\\a.md", "C:\\KB\\"));
        assert!(!super::under("C:\\KB2\\a.md", "C:\\KB"));
        assert!(!super::under("C:\\KB\\a.md", ""));
    }

    #[test]
    fn nomic_gets_task_prefixes() {
        assert_eq!(embed_prefix("nomic-embed-text:latest"), ("search_document: ", "search_query: "));
        assert_eq!(embed_prefix("bge-m3"), ("", ""));
    }
}

//! 前端可以呼叫的 Tauri 指令。這裡只負責轉接與「選哪一條連線」，規則都在 store／lock 模組裡。
//!
//! 資料存取的路由：解鎖中的鎖定分頁，內容在記憶體資料庫（mem）；其他分頁在主資料庫（main）。
//! 對解鎖分頁的修改先記下「有修改」，停止操作幾秒後才在背景重新加密寫回主資料庫（flush_due）；
//! 上鎖、匯出、匯入、關閉程式前一定先寫回。大分頁整頁加密一次要好幾百毫秒，不能每次修改都做。

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use rusqlite::{Connection, OptionalExtension};
use serde::Serialize;
use tauri::State;

use crate::lock;
use crate::store::attachments::{self, Attachment, NewAttachment, OpenTarget, Source};
use crate::store::chats::{self, Chat, ChatMessage, ChatSummary};
use crate::store::content::{self, TabContent};
use crate::store::nodes::{NewNode, Node, NodePatch};
use crate::store::relations::Relation;
use crate::store::search::{self, SearchHit};
use crate::store::tabs::{Camera, Tab};
use crate::store::transfer::{self, ExportFile, ImportReport};
use crate::store::{library, meta, nodes, open_in_memory, relations, tabs, Error, Result};

pub struct VaultState {
    main: Connection,
    mem: Connection,
    /// 目前解鎖中（明文在 mem）的鎖定分頁
    unlocked: HashSet<String>,
    session: lock::Session,
    /// 有修改、還沒重新加密寫回的解鎖分頁：（第一次修改, 最後一次修改）
    dirty: RefCell<HashMap<String, (Instant, Instant)>>,
}

/// 停止修改這麼久之後寫回
const FLUSH_IDLE: Duration = Duration::from_secs(3);
/// 一直有修改時，最久這麼久也要寫回一次
const FLUSH_MAX: Duration = Duration::from_secs(30);

impl VaultState {
    pub fn new(main: Connection) -> Result<Self> {
        Ok(Self { main, mem: open_in_memory()?, unlocked: HashSet::new(), session: lock::Session::default(), dirty: RefCell::default() })
    }

    pub(crate) fn main(&self) -> &Connection {
        &self.main
    }

    pub(crate) fn mem(&self) -> &Connection {
        &self.mem
    }

    /// 這個分頁的內容在哪一條連線。
    pub(crate) fn tab_conn(&self, tab_id: &str) -> &Connection {
        if self.unlocked.contains(tab_id) { &self.mem } else { &self.main }
    }

    /// 在記憶體資料庫裡找某筆資料屬於哪個分頁；不在記憶體裡就是在主資料庫。
    fn mem_tab_of(&self, sql: &str, id: &str) -> Option<String> {
        self.mem.query_row(sql, [id], |r| r.get(0)).optional().ok().flatten()
    }

    fn node_conn(&self, node_id: &str) -> (&Connection, Option<String>) {
        match self.mem_tab_of("SELECT tab_id FROM nodes WHERE id = ?1", node_id) {
            Some(t) => (&self.mem, Some(t)),
            None => (&self.main, None),
        }
    }

    fn relation_conn(&self, id: &str) -> (&Connection, Option<String>) {
        match self.mem_tab_of("SELECT tab_id FROM relations WHERE id = ?1", id) {
            Some(t) => (&self.mem, Some(t)),
            None => (&self.main, None),
        }
    }

    fn attachment_conn(&self, id: &str) -> (&Connection, Option<String>) {
        match self.mem_tab_of("SELECT n.tab_id FROM attachments a JOIN nodes n ON n.id = a.node_id WHERE a.id = ?1", id) {
            Some(t) => (&self.mem, Some(t)),
            None => (&self.main, None),
        }
    }

    fn chat_conn(&self, chat_id: &str) -> (&Connection, Option<String>) {
        match self.mem_tab_of("SELECT tab_id FROM chats WHERE id = ?1", chat_id) {
            Some(t) => (&self.mem, Some(t)),
            None => (&self.main, None),
        }
    }

    /// 修改了解鎖中的分頁之後：記下有修改，稍後由 flush_due 重新加密寫回。
    fn persist(&self, tab: Option<&str>) -> Result<()> {
        if let Some(t) = tab.filter(|t| self.unlocked.contains(*t)) {
            let now = Instant::now();
            self.dirty.borrow_mut().entry(t.to_string()).and_modify(|e| e.1 = now).or_insert((now, now));
        }
        Ok(())
    }

    /// 把這個分頁還沒寫回的修改馬上加密寫回。
    fn flush(&self, tab_id: &str) -> Result<()> {
        if !self.dirty.borrow().contains_key(tab_id) {
            return Ok(());
        }
        if self.unlocked.contains(tab_id) {
            // 失敗時保留「有修改」，下次再試；上鎖時也會再寫一次
            lock::persist(&self.main, &self.mem, &self.session, tab_id)?;
        }
        self.dirty.borrow_mut().remove(tab_id);
        Ok(())
    }

    /// 全部馬上寫回（匯出、匯入、關閉程式前）。
    pub(crate) fn flush_all(&self) -> Result<()> {
        let ids: Vec<String> = self.dirty.borrow().keys().cloned().collect();
        ids.iter().try_for_each(|t| self.flush(t))
    }

    /// 背景定時呼叫：停止修改夠久、或累積太久的分頁才寫回。
    pub(crate) fn flush_due(&self) -> Result<()> {
        let now = Instant::now();
        let due: Vec<String> = self
            .dirty
            .borrow()
            .iter()
            .filter(|(_, (first, last))| now - *last >= FLUSH_IDLE || now - *first >= FLUSH_MAX)
            .map(|(t, _)| t.clone())
            .collect();
        due.iter().try_for_each(|t| self.flush(t))
    }

    fn relock(&mut self, tab_id: &str) -> Result<()> {
        if self.unlocked.contains(tab_id) {
            // 解鎖後沒改過就不必重新加密（密文和記憶體裡的內容一樣）
            self.flush(tab_id)?;
            tabs::purge(&self.mem, tab_id)?;
            self.unlocked.remove(tab_id);
        }
        if self.unlocked.is_empty() {
            self.session.forget_key();
        }
        Ok(())
    }

    fn relock_all(&mut self) -> Result<()> {
        for t in self.unlocked.clone() {
            self.relock(&t)?;
        }
        self.session.forget_key();
        Ok(())
    }
}

pub struct Vault(pub Mutex<VaultState>);

pub(crate) fn state<'a>(v: &'a State<Vault>) -> Result<MutexGuard<'a, VaultState>> {
    v.0.lock().map_err(|_| Error::Invalid(tr!("知識庫連線異常，請重新啟動程式", "Lost the connection to the vault. Restart the app.").into()))
}

// ---- 分頁 ----

/// 分頁清單；解鎖中的分頁用記憶體裡的視角、重心與區塊（主資料庫裡這些都被清掉了）。
#[tauri::command]
pub fn tabs_list(v: State<Vault>) -> Result<Vec<Tab>> {
    let s = state(&v)?;
    let mut list = tabs::list(&s.main)?;
    for t in list.iter_mut().filter(|t| s.unlocked.contains(&t.id)) {
        let m = tabs::get(&s.mem, &t.id)?;
        t.anchor = m.anchor;
        t.camera = m.camera;
        t.zones = m.zones;
    }
    Ok(list)
}

/// 每個分頁的節點數；鎖定中的分頁不列出（不透露內容多寡）。
#[tauri::command]
pub fn tab_node_counts(v: State<Vault>) -> Result<Vec<(String, i64)>> {
    let s = state(&v)?;
    let locked: HashSet<String> = tabs::list(&s.main)?.into_iter().filter(|t| t.locked).map(|t| t.id).collect();
    let mut out: Vec<(String, i64)> = tabs::node_counts(&s.main)?.into_iter().filter(|(id, _)| !locked.contains(id)).collect();
    out.extend(tabs::node_counts(&s.mem)?.into_iter().filter(|(id, _)| s.unlocked.contains(id)));
    Ok(out)
}

/// 每個分頁的統計（分頁管理視窗）；鎖定中的分頁不列出（不透露內容多寡）。
#[tauri::command]
pub fn tab_stats(v: State<Vault>) -> Result<Vec<tabs::TabStats>> {
    let s = state(&v)?;
    let locked: HashSet<String> = tabs::list(&s.main)?.into_iter().filter(|t| t.locked).map(|t| t.id).collect();
    let mut out: Vec<tabs::TabStats> = tabs::stats(&s.main)?.into_iter().filter(|x| !locked.contains(&x.id)).collect();
    out.extend(tabs::stats(&s.mem)?.into_iter().filter(|x| s.unlocked.contains(&x.id)));
    Ok(out)
}

#[tauri::command]
pub fn tab_create(v: State<Vault>, name: String) -> Result<Tab> {
    tabs::create(&state(&v)?.main, &name)
}

/// 複製成新分頁（放在原分頁右邊；不複製對話紀錄）。加密的分頁不能複製：複製出來的內容會是明文。
#[tauri::command]
pub fn tab_duplicate(v: State<Vault>, id: String, name: String) -> Result<Tab> {
    let s = state(&v)?;
    if tabs::get(&s.main, &id)?.locked {
        return Err(Error::Invalid(tr!("加密的分頁目前不能複製（複製出來的內容會是明文）", "Encrypted tabs can't be duplicated yet (the copy would not be encrypted)").into()));
    }
    crate::store::duplicate::duplicate(&s.main, &id, &name)
}

#[tauri::command]
pub fn tab_rename(v: State<Vault>, id: String, name: String) -> Result<Tab> {
    tabs::rename(&state(&v)?.main, &id, &name)
}

#[tauri::command]
pub fn tab_move(v: State<Vault>, id: String, index: usize) -> Result<()> {
    tabs::move_to(&state(&v)?.main, &id, index)
}

/// 刪除分頁。加密的分頁一律要重新輸入密碼（即使已經解鎖：避免旁人趁解鎖中不用密碼就刪掉）。
#[tauri::command]
pub async fn tab_delete(v: State<'_, Vault>, id: String, password: Option<String>) -> Result<()> {
    let mut s = state(&v)?;
    if tabs::get(&s.main, &id)?.locked {
        let pw = password.ok_or_else(|| Error::Invalid(tr!("刪除加密的分頁需要密碼", "Deleting an encrypted tab needs the password").into()))?;
        let VaultState { main, session, unlocked, .. } = &mut *s;
        if let Err(e) = lock::confirm(main, session, &pw) {
            if unlocked.is_empty() {
                session.forget_key();
            }
            return Err(e);
        }
    }
    tabs::delete(&s.main, &id)?;
    s.dirty.borrow_mut().remove(&id);
    if s.unlocked.remove(&id) {
        tabs::purge(&s.mem, &id)?;
    }
    if s.unlocked.is_empty() {
        s.session.forget_key();
    }
    Ok(())
}

#[tauri::command]
pub fn tab_set_camera(v: State<Vault>, id: String, camera: Camera) -> Result<()> {
    let s = state(&v)?;
    tabs::set_camera(s.tab_conn(&id), &id, camera)?;
    s.persist(Some(&id))
}

#[tauri::command]
pub fn tab_set_zone(v: State<Vault>, id: String, bx: i64, by: i64, color: Option<String>) -> Result<()> {
    let s = state(&v)?;
    tabs::set_zone(s.tab_conn(&id), &id, bx, by, color.as_deref())?;
    s.persist(Some(&id))
}

#[tauri::command]
pub fn tab_replace_content(v: State<Vault>, id: String, content: TabContent) -> Result<()> {
    let s = state(&v)?;
    content::replace(s.tab_conn(&id), &id, &content)?;
    s.persist(Some(&id))
}

#[tauri::command]
pub fn active_tab_get(v: State<Vault>) -> Result<String> {
    tabs::ensure_default(&state(&v)?.main)
}

#[tauri::command]
pub fn active_tab_set(v: State<Vault>, id: String) -> Result<()> {
    let s = state(&v)?;
    tabs::get(&s.main, &id)?;
    meta::set(&s.main, meta::ACTIVE_TAB, &id)
}

// ---- 節點與關係 ----

#[tauri::command]
pub fn nodes_list(v: State<Vault>, tab_id: String) -> Result<Vec<Node>> {
    let s = state(&v)?;
    nodes::list(s.tab_conn(&tab_id), &tab_id)
}

#[tauri::command]
pub fn node_create(v: State<Vault>, node: NewNode) -> Result<Node> {
    let s = state(&v)?;
    let n = nodes::create(s.tab_conn(&node.tab_id), &node)?;
    s.persist(Some(&node.tab_id))?;
    Ok(n)
}

#[tauri::command]
pub fn node_update(v: State<Vault>, id: String, patch: NodePatch) -> Result<Node> {
    let s = state(&v)?;
    let (c, tab) = s.node_conn(&id);
    let n = nodes::update(c, &id, &patch)?;
    s.persist(tab.as_deref())?;
    Ok(n)
}

#[tauri::command]
pub fn nodes_set_positions(v: State<Vault>, items: Vec<(String, f64, f64)>) -> Result<()> {
    let s = state(&v)?;
    let Some((first, _, _)) = items.first() else { return Ok(()) };
    let (c, tab) = s.node_conn(first);
    nodes::set_positions(c, &items)?;
    s.persist(tab.as_deref())
}

#[tauri::command]
pub fn node_delete(v: State<Vault>, id: String) -> Result<()> {
    let s = state(&v)?;
    let (c, tab) = s.node_conn(&id);
    nodes::delete(c, &id)?;
    s.persist(tab.as_deref())
}

#[tauri::command]
pub fn relations_list(v: State<Vault>, tab_id: String) -> Result<Vec<Relation>> {
    let s = state(&v)?;
    relations::list(s.tab_conn(&tab_id), &tab_id)
}

#[tauri::command]
pub fn relation_create(v: State<Vault>, from_id: String, to_id: String, kind: String, origin: Option<relations::Origin>) -> Result<Relation> {
    let s = state(&v)?;
    let (c, tab) = s.node_conn(&from_id);
    let r = relations::create_with(c, &from_id, &to_id, &kind, &origin.unwrap_or_default())?;
    s.persist(tab.as_deref())?;
    Ok(r)
}

/// 整批建立關係（向量連結）：全部在同一個分頁，已經有的略過。回傳實際建立的關係。
#[tauri::command]
pub fn relations_create_many(v: State<Vault>, items: Vec<relations::NewRelation>, kind: String) -> Result<Vec<Relation>> {
    let s = state(&v)?;
    let Some(first) = items.first() else { return Ok(vec![]) };
    let (c, tab) = s.node_conn(&first.from_id);
    let out = relations::create_many(c, &items, &kind)?;
    s.persist(tab.as_deref())?;
    Ok(out)
}

/// 改關係類型（同一筆關係，出處跟著）；from_id 是有方向時的起點
#[tauri::command]
pub fn relation_retype(v: State<Vault>, id: String, kind: String, from_id: String) -> Result<Relation> {
    let s = state(&v)?;
    let (c, tab) = s.relation_conn(&id);
    let r = relations::retype(c, &id, &kind, &from_id)?;
    s.persist(tab.as_deref())?;
    Ok(r)
}

#[tauri::command]
pub fn relation_delete(v: State<Vault>, id: String) -> Result<()> {
    let s = state(&v)?;
    let (c, tab) = s.relation_conn(&id);
    relations::delete(c, &id)?;
    s.persist(tab.as_deref())
}

/// 搜尋：未鎖定的分頁加上解鎖中的分頁（鎖定且未解鎖的不會被搜到）。
#[tauri::command]
pub fn search(v: State<Vault>, query: String) -> Result<Vec<SearchHit>> {
    let s = state(&v)?;
    let mut hits = search::search(&s.main, &query, false)?;
    hits.extend(search::search(&s.mem, &query, true)?);
    Ok(hits)
}

/// 合併分頁：勾選的分頁複製成一個新分頁（原分頁保留）。受保護的分頁不能合併。
#[tauri::command]
pub async fn tab_merge(v: State<'_, Vault>, tab_ids: Vec<String>, name: String, dedupe: bool, zones: bool) -> Result<crate::store::merge::MergeReport> {
    let s = state(&v)?;
    crate::store::merge::merge(&s.main, &tab_ids, &name, dedupe, zones)
}

/// 背包：把節點放到目標分頁（複製或移動，同一個交易）。受保護的分頁不能搬入，也不能從受保護的分頁搬出
/// （受保護分頁的節點在記憶體資料庫，主資料庫讀不到就算找不到）。
#[tauri::command]
pub fn nodes_carry(v: State<Vault>, items: Vec<crate::store::carry::CarryItem>, to: String, x: f64, y: f64) -> Result<crate::store::carry::CarryReport> {
    let s = state(&v)?;
    if s.unlocked.contains(&to) || tabs::get(&s.main, &to)?.locked {
        return Err(Error::Invalid(tr!("受保護的分頁不能放入背包的節點", "Nodes from the backpack can't be put into a protected tab").into()));
    }
    crate::store::carry::drop_into(&s.main, &items, &to, (x, y))
}

/// 檔案管理器的清單：未鎖定的分頁加上解鎖中的分頁；鎖定中的分頁完全不列出（連數量都不給）。
#[tauri::command]
pub fn library_list(v: State<Vault>) -> Result<library::Library> {
    let s = state(&v)?;
    let open: HashSet<String> = tabs::list(&s.main)?.into_iter().filter(|t| !t.locked).map(|t| t.id).collect();
    let mut lib = library::list(&s.main, &open)?;
    let more = library::list(&s.mem, &s.unlocked)?;
    lib.nodes.extend(more.nodes);
    lib.chats.extend(more.chats);
    lib.sources.extend(more.sources);
    // 附件的檔案在不在、多大（只記路徑的外部檔案；資料夾不往下算）
    for s in lib.sources.iter_mut().filter(|s| s.kind == "file") {
        let Some(uri) = s.uri.as_deref().filter(|u| !u.is_empty()) else { continue };
        match std::fs::metadata(uri) {
            Ok(m) if m.is_dir() => s.disk = "dir".into(),
            Ok(m) => {
                s.disk = "file".into();
                s.file_size = Some(m.len() as i64);
            }
            Err(_) => s.disk = "missing".into(),
        }
    }
    Ok(lib)
}

/// 知識庫資料夾佔用的空間：資料庫（含 WAL 日誌）、自動備份、複製進來的檔案、其他
#[derive(Serialize)]
pub struct VaultUsage {
    dir: String,
    db: u64,
    backups: u64,
    backup_count: u64,
    files: u64,
    other: u64,
}

/// 資料夾裡所有檔案的大小與個數（往下層算）
fn dir_size(p: &std::path::Path) -> (u64, u64) {
    let Ok(rd) = std::fs::read_dir(p) else { return (0, 0) };
    let mut out = (0, 0);
    for e in rd.flatten() {
        let Ok(m) = e.metadata() else { continue };
        if m.is_dir() {
            let (b, n) = dir_size(&e.path());
            out = (out.0 + b, out.1 + n);
        } else {
            out = (out.0 + m.len(), out.1 + 1);
        }
    }
    out
}

#[tauri::command]
pub fn library_usage(app: tauri::AppHandle) -> Result<VaultUsage> {
    let dir = vault_dir(&app)?;
    let (total, _) = dir_size(&dir);
    let db = ["vault.db", "vault.db-wal", "vault.db-shm"].iter().filter_map(|f| std::fs::metadata(dir.join(f)).ok()).map(|m| m.len()).sum();
    let (backups, backup_count) = dir_size(&dir.join("backups"));
    let (files, _) = dir_size(&dir.join("files"));
    Ok(VaultUsage { dir: dir.display().to_string(), db, backups, backup_count, files, other: total.saturating_sub(db + backups + files) })
}

// ---- 附件 ----

#[derive(Serialize)]
pub struct TabAttachments {
    sources: Vec<Source>,
    attachments: Vec<Attachment>,
}

#[tauri::command]
pub fn attachments_list(v: State<Vault>, tab_id: String) -> Result<TabAttachments> {
    let s = state(&v)?;
    let c = s.tab_conn(&tab_id);
    Ok(TabAttachments { sources: attachments::sources_of_tab(c, &tab_id)?, attachments: attachments::attachments_of_tab(c, &tab_id)? })
}

#[tauri::command]
pub fn attachment_add(v: State<Vault>, attachment: NewAttachment) -> Result<(Attachment, Source)> {
    let s = state(&v)?;
    let (c, tab) = s.node_conn(&attachment.node_id);
    let out = attachments::add(c, &attachment)?;
    s.persist(tab.as_deref())?;
    Ok(out)
}

#[tauri::command]
pub fn attachment_remove(v: State<Vault>, id: String) -> Result<()> {
    let s = state(&v)?;
    let (c, tab) = s.attachment_conn(&id);
    attachments::remove(c, &id)?;
    s.persist(tab.as_deref())
}

/// 用作業系統預設的程式開啟附件。前端只傳附件 id，實際路徑由資料庫查出，
/// 所以網頁內容無法要求程式開啟任意路徑。
#[tauri::command]
pub fn attachment_open(app: tauri::AppHandle, v: State<Vault>, id: String) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    let target = {
        let s = state(&v)?;
        let (c, _) = s.attachment_conn(&id);
        attachments::open_target(c, &id)?
    };
    let res = match &target {
        OpenTarget::Url(u) => app.opener().open_url(u, None::<&str>),
        OpenTarget::Path(p) => {
            attachments::ensure_exists(p)?;
            app.opener().open_path(p, None::<&str>)
        }
    };
    res.map_err(|e| Error::Invalid(trf!("無法開啟：{e}", "Can't open: {e}")))
}

// ---- 密碼鎖 ----

#[derive(Serialize)]
pub struct LockStatus {
    has_password: bool,
    level: Option<String>,
    /// 解鎖中的分頁
    unlocked: Vec<String>,
}

#[tauri::command]
pub fn lock_status(v: State<Vault>) -> Result<LockStatus> {
    let s = state(&v)?;
    let level = lock::level(&s.main)?;
    Ok(LockStatus { has_password: level.is_some(), level, unlocked: s.unlocked.iter().cloned().collect() })
}

#[tauri::command]
pub async fn password_set(v: State<'_, Vault>, level: String, password: String) -> Result<()> {
    let mut s = state(&v)?;
    let VaultState { main, session, .. } = &mut *s;
    lock::set_password(main, session, &level, &password)?;
    if s.unlocked.is_empty() {
        s.session.forget_key();
    }
    Ok(())
}

#[tauri::command]
pub async fn password_change(v: State<'_, Vault>, old: String, level: String, password: String) -> Result<()> {
    let mut s = state(&v)?;
    let VaultState { main, session, .. } = &mut *s;
    lock::change_password(main, session, &old, &level, &password)?;
    if s.unlocked.is_empty() {
        s.session.forget_key();
    }
    Ok(())
}

#[tauri::command]
pub async fn password_remove(v: State<'_, Vault>, password: String) -> Result<()> {
    let mut s = state(&v)?;
    let VaultState { main, session, .. } = &mut *s;
    lock::remove_password(main, session, &password)
}

/// 把分頁設成受保護（加密）。完成後分頁是鎖定狀態。
#[tauri::command]
pub async fn tab_protect(v: State<'_, Vault>, id: String, password: Option<String>) -> Result<()> {
    let mut s = state(&v)?;
    let VaultState { main, session, .. } = &mut *s;
    lock::ensure_key(main, session, password.as_deref())?;
    lock::protect(main, session, &id)?;
    // 個人知識庫裡從這個分頁寫入的複本是明文：一起移除，寫到同步資料夾的筆記檔也刪掉（docs/data-format.md §2.9）
    let files = crate::store::kb::node_files_from_tab(main, &id)?;
    crate::kb_commands::remove_node_files(&files);
    crate::store::kb::delete_from_tab(main, &id)?;
    if s.unlocked.is_empty() {
        s.session.forget_key();
    }
    Ok(())
}

/// 解鎖（暫時檢視）。這次執行期間已經輸入過密碼、還有其他分頁解鎖中時，不必再輸入。
#[tauri::command]
pub async fn tab_unlock(v: State<'_, Vault>, id: String, password: Option<String>) -> Result<()> {
    let mut s = state(&v)?;
    // 已經解鎖過又再解鎖一次：先把還沒寫回的修改寫回，否則會被密文裡的舊內容蓋掉
    s.flush(&id)?;
    let VaultState { main, mem, session, unlocked, .. } = &mut *s;
    lock::ensure_key(main, session, password.as_deref())?;
    lock::load_into(main, mem, session, &id)?;
    unlocked.insert(id);
    Ok(())
}

#[tauri::command]
pub fn tab_relock(v: State<Vault>, id: String) -> Result<()> {
    state(&v)?.relock(&id)
}

/// 鎖上全部（手動或閒置自動鎖定）：寫回密文、清掉記憶體中的明文與金鑰。
#[tauri::command]
pub fn lock_all(v: State<Vault>) -> Result<()> {
    state(&v)?.relock_all()
}

/// 永久解除保護：把內容以明文寫回主資料庫。
#[tauri::command]
pub async fn tab_unprotect(v: State<'_, Vault>, id: String, password: String) -> Result<()> {
    let mut s = state(&v)?;
    let VaultState { main, mem, session, unlocked, dirty } = &mut *s;
    // 永久解除保護會把內容以明文寫回：一律重新輸入密碼
    let r = (|| {
        lock::confirm(main, session, &password)?;
        if !unlocked.contains(&id) {
            lock::load_into(main, mem, session, &id)?;
        }
        lock::unprotect(main, mem, &id)?;
        dirty.get_mut().remove(&id);
        unlocked.remove(&id);
        Ok(())
    })();
    // 失敗時也不要把剛解開的金鑰留著
    if unlocked.is_empty() {
        session.forget_key();
    }
    r
}

// ---- 匯出與匯入 ----

fn io_err(what: &str, e: impl std::fmt::Display) -> Error {
    Error::Invalid(trf!("{what}：{e}", "{what}: {e}"))
}

/// 匯出內容：未鎖定分頁是明文；鎖定分頁以密文匯出（連同金鑰資訊），絕不寫出明文。
fn export_file(s: &VaultState) -> Result<ExportFile> {
    s.flush_all()?;
    let mut f = transfer::export_all(&s.main, env!("CARGO_PKG_VERSION"))?;
    f.crypto = lock::crypto_json(&s.main)?;
    f.tab_secrets = transfer::secrets(&s.main)?;
    Ok(f)
}

/// 端對端測試（scripts/e2e/）用：不經過存檔對話框，直接回傳完整匯出的內容。只有開發版（debug build）能用。
#[tauri::command]
pub fn e2e_export(v: State<Vault>) -> Result<ExportFile> {
    if !cfg!(debug_assertions) {
        return Err(Error::Invalid("e2e_export is only available in debug builds".into()));
    }
    export_file(&*state(&v)?)
}

/// 匯出整個知識庫成 JSON（tab_ids 有值時只匯出那些分頁）。跳出存檔對話框；使用者取消時回傳 None。
#[tauri::command]
pub async fn export_json(app: tauri::AppHandle, v: State<'_, Vault>, suggested_name: String, tab_ids: Option<Vec<String>>) -> Result<Option<String>> {
    use tauri_plugin_dialog::DialogExt;
    let file = match tab_ids {
        None => export_file(&*state(&v)?)?,
        Some(ids) => {
            // 只匯出挑選的分頁：受保護的分頁照樣以密文匯出（含金鑰資訊），絕不寫出明文
            let s = state(&v)?;
            s.flush_all()?;
            let ids: HashSet<String> = ids.into_iter().collect();
            let mut f = transfer::export_tabs(&s.main, &ids, env!("CARGO_PKG_VERSION"))?;
            f.tab_secrets = transfer::secrets(&s.main)?.into_iter().filter(|x| x.get("tab_id").and_then(|t| t.as_str()).is_some_and(|t| ids.contains(t))).collect();
            if !f.tab_secrets.is_empty() {
                f.crypto = lock::crypto_json(&s.main)?;
            }
            if f.tabs.is_empty() {
                return Err(Error::Invalid(tr!("沒有選任何分頁", "No tabs selected").into()));
            }
            f
        }
    };
    let Some(path) = app.dialog().file().set_file_name(&suggested_name).add_filter(tr!("NEURO//VAULT 備份", "NEURO//VAULT backup"), &["json"]).blocking_save_file() else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| io_err(tr!("無法使用這個位置", "Can't use this location"), e))?;
    let text = serde_json::to_string_pretty(&file).map_err(|e| io_err(tr!("無法產生備份", "Can't create the backup"), e))?;
    std::fs::write(&path, text).map_err(|e| io_err(tr!("無法寫入檔案", "Can't write the file"), e))?;
    Ok(Some(path.display().to_string()))
}

/// 讀取要匯入的檔案內容（前端負責判斷格式與轉換舊版）。使用者取消時回傳 None。
#[tauri::command]
pub async fn import_read(app: tauri::AppHandle) -> Result<Option<(String, String)>> {
    use tauri_plugin_dialog::DialogExt;
    const MAX_BYTES: u64 = 200 * 1024 * 1024;
    let Some(path) = app.dialog().file().add_filter(tr!("JSON 備份", "JSON backup"), &["json"]).blocking_pick_file() else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| io_err(tr!("無法使用這個檔案", "Can't use this file"), e))?;
    let size = std::fs::metadata(&path).map_err(|e| io_err(tr!("無法讀取檔案", "Can't read the file"), e))?.len();
    if size > MAX_BYTES {
        return Err(Error::Invalid(tr!("檔案超過 200 MB，無法匯入", "The file is over 200 MB and can't be imported").into()));
    }
    let text = std::fs::read_to_string(&path).map_err(|e| io_err(tr!("無法讀取檔案（需要 UTF-8 文字檔）", "Can't read the file (it must be UTF-8 text)"), e))?;
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    Ok(Some((name, text)))
}

/// 匯入有加密分頁的備份前，先確認備份當時的密碼對不對（錯誤次數和解鎖共用 5 次等 30 秒）。
#[tauri::command]
pub async fn import_check_backup(v: State<'_, Vault>, crypto: Option<serde_json::Value>, password: String) -> Result<()> {
    let mut s = state(&v)?;
    lock::backup_key(&mut s.session, crypto.as_ref(), &password).map(|_| ())
}

/// 加入或增量匯入加密分頁前，確認目前知識庫的密碼（匯入的分頁要用它重新加密）。
#[tauri::command]
pub async fn import_check_current(v: State<'_, Vault>, password: String) -> Result<()> {
    let mut s = state(&v)?;
    let VaultState { main, session, unlocked, .. } = &mut *s;
    lock::unlock_key(main, session, &password)?;
    if unlocked.is_empty() {
        session.forget_key();
    }
    Ok(())
}

/// 把 v4 資料寫進知識庫。取代整個知識庫之前，先把目前內容備份到 vault/backups/，
/// 並先把解鎖中的分頁全部鎖上。
/// 檔案裡有加密分頁時（§5.7）：backup_password 是備份當時的密碼；current_password 是目前知識庫的密碼
/// （加入、增量匯入而且目前有密碼時才需要）。沒有給備份的密碼時，取代匯入整個不做，加入時略過加密分頁。
#[tauri::command]
pub async fn import_apply(
    app: tauri::AppHandle,
    v: State<'_, Vault>,
    mut file: ExportFile,
    mode: transfer::Mode,
    backup_password: Option<String>,
    current_password: Option<String>,
) -> Result<ImportReport> {
    let mut s = state(&v)?;
    s.flush_all()?;
    let encrypted = !file.tab_secrets.is_empty();
    // 先確認密碼，任何一個不對就什麼都不做
    let backup_key = match (&backup_password, encrypted) {
        (Some(pw), true) => Some(lock::backup_key(&mut s.session, file.crypto.as_ref(), pw)?),
        _ => None,
    };
    if mode == transfer::Mode::Replace && encrypted && backup_key.is_none() {
        return Err(Error::Invalid(tr!("這份備份有加密分頁，取代匯入需要備份當時的密碼", "This backup has encrypted tabs. Replacing needs the password the backup was made with.").into()));
    }
    let has_password = lock::level(&s.main)?.is_some();
    if mode != transfer::Mode::Replace && backup_key.is_some() && has_password {
        let pw = current_password.ok_or_else(|| Error::Invalid(tr!("需要目前知識庫的密碼，才能把匯入的分頁加密", "The current vault's password is needed to encrypt the imported tabs").into()))?;
        // 密碼錯誤時 session 裡原本的金鑰不動（解鎖中的分頁還要用）
        let VaultState { main, session, .. } = &mut *s;
        lock::unlock_key(main, session, &pw)?;
    }
    if mode == transfer::Mode::Replace {
        s.relock_all()?;
        let current = export_file(&s)?;
        let dir = crate::paths::data(&app).map_err(|e| io_err(tr!("找不到程式資料夾", "Can't find the app folder"), e))?.join("vault").join("backups");
        std::fs::create_dir_all(&dir).map_err(|e| io_err(tr!("無法建立備份資料夾", "Can't create the backup folder"), e))?;
        let text = serde_json::to_string_pretty(&current).map_err(|e| io_err(tr!("無法產生備份", "Can't create the backup"), e))?;
        std::fs::write(dir.join(format!("before-import-{}.json", crate::store::now_ms())), text).map_err(|e| io_err(tr!("無法寫入備份", "Can't write the backup"), e))?;
    }
    let crypto = file.crypto.clone();
    let restore = |tx: &rusqlite::Connection| lock::restore_crypto(tx, crypto.as_ref());
    let rep = match (mode, backup_key) {
        // 取代：密文與備份當時的金鑰資訊原樣還原，不重新加密
        (transfer::Mode::Replace, Some(_)) => {
            let rep = transfer::apply_with(&s.main, &file, mode, transfer::Secrets::Keep { restore: &restore })?;
            s.session.forget_key();
            rep
        }
        // 加入、增量：解開後換 id，用目前的金鑰（沒有密碼時沿用備份的）在同一個交易裡重新加密
        (_, Some(k)) => {
            let tabs = lock::open_backup_tabs(&mut file, &k)?;
            if !has_password {
                s.session.use_key(k);
            }
            let VaultState { main, session, unlocked, .. } = &mut *s;
            let sess = &*session;
            let seal = |tx: &rusqlite::Connection, id: &str| lock::protect_in(tx, sess, id);
            let rep = transfer::apply_with(main, &file, mode, transfer::Secrets::Reseal { tabs, seal: &seal, restore: if has_password { None } else { Some(&restore) } });
            lock::wipe_journal(main)?;
            if unlocked.is_empty() {
                session.forget_key();
            }
            rep?
        }
        _ => transfer::apply(&s.main, &file, mode)?,
    };
    Ok(rep)
}

// ---- 對話紀錄（§2.8）----

/// 分頁是鎖定的而且還沒解鎖：不能讀寫它的對話
fn ensure_open(s: &VaultState, tab_id: &str) -> Result<()> {
    if tabs::get(&s.main, tab_id)?.locked && !s.unlocked.contains(tab_id) {
        return Err(Error::Invalid(tr!("這個分頁鎖定中，請先解鎖", "This tab is locked. Unlock it first.").into()));
    }
    Ok(())
}

#[tauri::command]
pub fn chats_list(v: State<Vault>, tab_id: String) -> Result<Vec<ChatSummary>> {
    let s = state(&v)?;
    ensure_open(&s, &tab_id)?;
    chats::list(s.tab_conn(&tab_id), &tab_id)
}

/// 每個分頁有幾段對話；鎖定中（未解鎖）的分頁不列出。
#[tauri::command]
pub fn chat_counts(v: State<Vault>) -> Result<Vec<(String, i64)>> {
    let s = state(&v)?;
    let locked: HashSet<String> = tabs::list(&s.main)?.into_iter().filter(|t| t.locked).map(|t| t.id).collect();
    let mut out: Vec<(String, i64)> = chats::counts(&s.main)?.into_iter().filter(|(id, _)| !locked.contains(id)).collect();
    out.extend(chats::counts(&s.mem)?.into_iter().filter(|(id, _)| s.unlocked.contains(id)));
    Ok(out)
}

/// 一段對話的資料（標題、來源、所在分頁）；鎖定中的分頁裡的對話找不到
#[tauri::command]
pub fn chat_get(v: State<Vault>, chat_id: String) -> Result<Chat> {
    let s = state(&v)?;
    let (c, _) = s.chat_conn(&chat_id);
    chats::get(c, &chat_id)
}

#[tauri::command]
pub fn chat_messages(v: State<Vault>, chat_id: String) -> Result<Vec<ChatMessage>> {
    let s = state(&v)?;
    let (c, _) = s.chat_conn(&chat_id);
    chats::messages(c, &chat_id)
}

/// 節點的書僮對話（筆記模式）；還沒有時是 null
#[tauri::command]
pub fn chat_of_node(v: State<Vault>, tab_id: String, node_id: String) -> Result<Option<Chat>> {
    let s = state(&v)?;
    ensure_open(&s, &tab_id)?;
    chats::of_node(s.tab_conn(&tab_id), &node_id)
}

/// 節點的書僮對話：沒有時建立（第一次問書僮時）
#[tauri::command]
pub fn chat_for_node(v: State<Vault>, tab_id: String, node_id: String, title: String) -> Result<Chat> {
    let s = state(&v)?;
    ensure_open(&s, &tab_id)?;
    let ch = chats::for_node(s.tab_conn(&tab_id), &tab_id, &node_id, &title)?;
    s.persist(Some(&tab_id))?;
    Ok(ch)
}

#[tauri::command]
pub fn chat_create(v: State<Vault>, tab_id: String, title: String) -> Result<Chat> {
    let s = state(&v)?;
    ensure_open(&s, &tab_id)?;
    let ch = chats::create(s.tab_conn(&tab_id), &tab_id, &title)?;
    s.persist(Some(&tab_id))?;
    Ok(ch)
}

#[tauri::command]
pub fn chat_append(
    v: State<Vault>,
    chat_id: String,
    role: String,
    content: String,
    ai_model: Option<String>,
    files: Option<Vec<chats::ChatFile>>,
    quote: Option<String>,
) -> Result<ChatMessage> {
    let s = state(&v)?;
    let (c, tab) = s.chat_conn(&chat_id);
    let m = chats::append_quoted(c, &chat_id, &role, &content, ai_model.as_deref(), files.as_deref().unwrap_or(&[]), quote.as_deref())?;
    s.persist(tab.as_deref())?;
    Ok(m)
}

#[tauri::command]
pub fn chat_rename(v: State<Vault>, chat_id: String, title: String) -> Result<Chat> {
    let s = state(&v)?;
    let (c, tab) = s.chat_conn(&chat_id);
    let ch = chats::rename(c, &chat_id, &title)?;
    s.persist(tab.as_deref())?;
    Ok(ch)
}

#[tauri::command]
pub fn chat_delete(v: State<Vault>, chat_id: String) -> Result<()> {
    let s = state(&v)?;
    let (c, tab) = s.chat_conn(&chat_id);
    chats::delete(c, &chat_id)?;
    s.persist(tab.as_deref())
}

/// 刪掉一則訊息（重新回答時換掉原本的回答）
#[tauri::command]
pub fn chat_message_delete(v: State<Vault>, message_id: String) -> Result<()> {
    let s = state(&v)?;
    let tab = s.mem_tab_of("SELECT c.tab_id FROM chat_messages m JOIN chats c ON c.id = m.chat_id WHERE m.id = ?1", &message_id);
    let c = if tab.is_some() { &s.mem } else { &s.main };
    chats::delete_message(c, &message_id)?;
    s.persist(tab.as_deref())
}

/// 對話搬家：把解析好的對話存進分頁的對話紀錄
#[tauri::command]
pub fn chats_import(v: State<Vault>, tab_id: String, chats: Vec<chats::ImportedChat>) -> Result<Vec<Chat>> {
    let s = state(&v)?;
    ensure_open(&s, &tab_id)?;
    let out = chats::import(s.tab_conn(&tab_id), &tab_id, &chats)?;
    s.persist(Some(&tab_id))?;
    Ok(out)
}

/// 建立對話節點（§2.7）：已經有的略過，回傳建立的節點
#[tauri::command]
pub fn chat_nodes_add(v: State<Vault>, tab_id: String, items: Vec<chats::ChatNodeAt>) -> Result<Vec<Node>> {
    let s = state(&v)?;
    ensure_open(&s, &tab_id)?;
    let out = chats::add_nodes(s.tab_conn(&tab_id), &tab_id, &items)?;
    if !out.is_empty() {
        s.persist(Some(&tab_id))?;
    }
    Ok(out)
}

/// 這個分頁裡已經有對話節點的對話 id
#[tauri::command]
pub fn chat_nodes_of(v: State<Vault>, tab_id: String) -> Result<Vec<String>> {
    let s = state(&v)?;
    ensure_open(&s, &tab_id)?;
    chats::with_nodes(s.tab_conn(&tab_id), &tab_id)
}

/// 對話搬家的重複偵測：已經搬過的對話在哪個分頁（鎖定中的分頁看不到，不算）
#[derive(serde::Serialize)]
pub struct ImportedHit {
    origin_id: String,
    tab_id: String,
    tab_name: String,
}

#[tauri::command]
pub fn chats_imported(v: State<Vault>, origin: String, ids: Vec<String>) -> Result<Vec<ImportedHit>> {
    let s = state(&v)?;
    let tabs_all = tabs::list(&s.main)?;
    let name = |id: &str| tabs_all.iter().find(|t| t.id == id).map(|t| (t.locked, t.name.clone()));
    let mut out = Vec::new();
    for (oid, tab) in chats::find_imported(&s.main, &origin, &ids)?.into_iter().chain(chats::find_imported(&s.mem, &origin, &ids)?) {
        let Some((locked, tab_name)) = name(&tab) else { continue };
        if locked && !s.unlocked.contains(&tab) {
            continue;
        }
        if !out.iter().any(|h: &ImportedHit| h.origin_id == oid) {
            out.push(ImportedHit { origin_id: oid, tab_id: tab, tab_name });
        }
    }
    Ok(out)
}

/// 刪掉一個分頁的全部對話
#[tauri::command]
pub fn chats_clear(v: State<Vault>, tab_id: String) -> Result<()> {
    let s = state(&v)?;
    ensure_open(&s, &tab_id)?;
    chats::delete_of_tab(s.tab_conn(&tab_id), &tab_id)?;
    s.persist(Some(&tab_id))
}

// ---- 介面設定 ----

fn settings_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf> {
    Ok(crate::paths::config(app).map_err(|e| io_err(tr!("找不到程式設定資料夾", "Can't find the app settings folder"), e))?.join("settings.json"))
}

#[tauri::command]
pub fn settings_load(app: tauri::AppHandle) -> Result<serde_json::Value> {
    Ok(crate::settings::load(&settings_path(&app)?))
}

#[tauri::command]
pub fn settings_save(app: tauri::AppHandle, value: serde_json::Value) -> Result<()> {
    crate::settings::save(&settings_path(&app)?, &value)
}

/// 匯出設定檔（內容由前端產生，已排除不該帶走的欄位）。跳出存檔對話框；使用者取消時回傳 None。
#[tauri::command]
pub async fn settings_export(app: tauri::AppHandle, text: String, suggested_name: String) -> Result<Option<String>> {
    use tauri_plugin_dialog::DialogExt;
    let Some(path) = app.dialog().file().set_file_name(&suggested_name).add_filter(tr!("NEURO//VAULT 設定檔", "NEURO//VAULT settings"), &["json"]).blocking_save_file() else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| io_err(tr!("無法使用這個位置", "Can't use this location"), e))?;
    std::fs::write(&path, text).map_err(|e| io_err(tr!("無法寫入檔案", "Can't write the file"), e))?;
    Ok(Some(path.display().to_string()))
}

/// 讀取要匯入的設定檔（前端負責驗證與套用）。使用者取消時回傳 None。
#[tauri::command]
pub async fn settings_import_read(app: tauri::AppHandle) -> Result<Option<String>> {
    use tauri_plugin_dialog::DialogExt;
    const MAX_BYTES: u64 = 5 * 1024 * 1024;
    let Some(path) = app.dialog().file().add_filter(tr!("NEURO//VAULT 設定檔", "NEURO//VAULT settings"), &["json"]).blocking_pick_file() else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| io_err(tr!("無法使用這個檔案", "Can't use this file"), e))?;
    let size = std::fs::metadata(&path).map_err(|e| io_err(tr!("無法讀取檔案", "Can't read the file"), e))?.len();
    if size > MAX_BYTES {
        return Err(Error::Invalid(tr!("檔案超過 5 MB，不像是設定檔", "The file is over 5 MB; it doesn't look like a settings file").into()));
    }
    let text = std::fs::read_to_string(&path).map_err(|e| io_err(tr!("無法讀取檔案（需要 UTF-8 文字檔）", "Can't read the file (it must be UTF-8 text)"), e))?;
    Ok(Some(text))
}

fn vault_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf> {
    Ok(crate::paths::data(app).map_err(|e| io_err(tr!("找不到程式資料夾", "Can't find the app folder"), e))?.join("vault"))
}

/// 知識庫資料夾的位置（設定頁顯示用）
#[tauri::command]
pub fn data_dir(app: tauri::AppHandle) -> Result<String> {
    Ok(vault_dir(&app)?.display().to_string())
}

/// 用檔案總管打開知識庫資料夾
#[tauri::command]
pub fn data_dir_open(app: tauri::AppHandle) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    let dir = vault_dir(&app)?;
    app.opener().open_path(dir.display().to_string(), None::<&str>).map_err(|e| io_err(tr!("無法開啟資料夾", "Can't open the folder"), e))
}

/// 介面語言改變時：之後的錯誤訊息與預設文字改用這個語言
#[tauri::command]
pub fn set_lang(lang: String) {
    crate::i18n::set_lang(&lang);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn secret(s: &VaultState, tab: &str) -> String {
        s.main.query_row("SELECT ciphertext FROM tab_secrets WHERE tab_id = ?1", [tab], |r| r.get(0)).unwrap()
    }

    /// 解鎖分頁的修改先記下，flush 才重新加密；上鎖時一定寫回
    #[test]
    fn edits_to_unlocked_tab_are_flushed_later() {
        let mut s = VaultState::new(crate::store::open_in_memory().unwrap()).unwrap();
        let t = tabs::ensure_default(&s.main).unwrap();
        lock::set_password(&s.main, &mut s.session, lock::LEVEL_BASIC, "1234").unwrap();
        lock::protect(&s.main, &s.session, &t).unwrap();
        lock::load_into(&s.main, &s.mem, &s.session, &t).unwrap();
        s.unlocked.insert(t.clone());

        // 沒改過就上鎖：密文不變
        let before = secret(&s, &t);
        s.relock(&t).unwrap();
        assert_eq!(secret(&s, &t), before);

        lock::unlock_key(&s.main, &mut s.session, "1234").unwrap();
        lock::load_into(&s.main, &s.mem, &s.session, &t).unwrap();
        s.unlocked.insert(t.clone());
        nodes::create(&s.mem, &NewNode { title: "新的".into(), ..NewNode::at(&t, 0.0, 0.0) }).unwrap();
        s.persist(Some(&t)).unwrap();
        s.flush_due().unwrap();
        assert_eq!(secret(&s, &t), before, "剛修改完還不寫回");

        s.relock(&t).unwrap();
        assert_ne!(secret(&s, &t), before);
        assert!(s.dirty.borrow().is_empty());
        lock::unlock_key(&s.main, &mut s.session, "1234").unwrap();
        lock::load_into(&s.main, &s.mem, &s.session, &t).unwrap();
        assert_eq!(nodes::list(&s.mem, &t).unwrap().len(), 1);
    }
}

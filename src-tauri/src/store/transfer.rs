//! 匯出與匯入（docs/data-format.md §4、§5.6）。
//! 匯出：整個知識庫轉成 v4 JSON。匯入：v4 格式的資料寫進知識庫；舊版 JSON 由前端先轉成 v4。
//! 匯入時逐列檢查參照，壞掉的資料列略過並寫進報告，不讓整個匯入失敗。

use std::collections::{HashMap, HashSet};

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use super::attachments::{self, Attachment, Source};
use super::chats::{self, Chat, ChatMessage};
use super::kb::{self, KbEntry};
use super::error::{invalid, Result};
use super::nodes::{self, Node};
use super::relations::{self, Relation};
use super::tabs::{self, Tab};
use super::{meta, new_id, now_ms};

pub const FORMAT: &str = "neurovault";
pub const VERSION: i64 = 4;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TypeDef {
    pub key: String,
    pub applies_to: String,
    pub name: String,
    pub directed: bool,
    pub color: Option<String>,
    pub builtin: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Citation {
    pub id: String,
    pub target_kind: String,
    pub target_id: String,
    pub source_id: String,
    pub loc_kind: String,
    pub loc_start: Option<f64>,
    pub loc_end: Option<f64>,
    pub loc_anchor: Option<String>,
    pub quote: String,
    pub created_by: String,
    pub ai_model: Option<String>,
    pub confidence: Option<f64>,
    pub created_at: i64,
    pub updated_at: i64,
}

pub const SCOPE_FULL: &str = "full";
pub const SCOPE_TABS: &str = "tabs";

fn full_scope() -> String {
    SCOPE_FULL.into()
}

/// v4 匯出檔的內容。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ExportFile {
    pub format: String,
    pub version: i64,
    #[serde(default)]
    pub exported_at: i64,
    #[serde(default)]
    pub app_version: String,
    /// full（完整備份）或 tabs（只匯出挑選的分頁，匯入時一律加入成新分頁）；舊檔沒有這個欄位，視為 full
    #[serde(default = "full_scope")]
    pub scope: String,
    #[serde(default)]
    pub active_tab: Option<String>,
    /// 鎖定分頁的金鑰資訊（密碼鎖完成後才會有內容）
    #[serde(default)]
    pub crypto: Option<serde_json::Value>,
    #[serde(default)]
    pub types: Vec<TypeDef>,
    pub tabs: Vec<Tab>,
    #[serde(default)]
    pub tab_secrets: Vec<serde_json::Value>,
    #[serde(default)]
    pub nodes: Vec<Node>,
    #[serde(default)]
    pub relations: Vec<Relation>,
    #[serde(default)]
    pub sources: Vec<Source>,
    #[serde(default)]
    pub attachments: Vec<Attachment>,
    #[serde(default)]
    pub citations: Vec<Citation>,
    /// 對話紀錄（2026-10-01 加入；舊的 v4 檔案沒有，視為空的）
    #[serde(default)]
    pub chats: Vec<Chat>,
    #[serde(default)]
    pub chat_messages: Vec<ChatMessage>,
    /// 個人知識庫（2026-10-04 加入；只有完整備份會帶，舊檔沒有時視為空的）
    #[serde(default)]
    pub kb_entries: Vec<KbEntry>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct ImportReport {
    pub tabs: usize,
    pub nodes: usize,
    pub relations: usize,
    pub sources: usize,
    pub attachments: usize,
    pub citations: usize,
    pub chats: usize,
    /// 個人知識庫的條目
    pub kb_entries: usize,
    /// 增量匯入時，知識庫裡已經有而略過的分頁數
    pub existing: usize,
    /// 匯入的加密分頁（維持鎖定；取代匯入時原樣還原，加入時用目前的密碼重新加密）
    pub encrypted: usize,
    /// 略過的資料與原因（給使用者看）
    pub skipped: Vec<String>,
}

fn types(c: &Connection) -> Result<Vec<TypeDef>> {
    let mut st = c.prepare("SELECT key, applies_to, name, directed, color, builtin, created_at, updated_at FROM types ORDER BY builtin DESC, key")?;
    let rows = st.query_map([], |r| {
        Ok(TypeDef {
            key: r.get(0)?,
            applies_to: r.get(1)?,
            name: r.get(2)?,
            directed: r.get(3)?,
            color: r.get(4)?,
            builtin: r.get(5)?,
            created_at: r.get(6)?,
            updated_at: r.get(7)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

const CITATION_COLUMNS: &str = "id, target_kind, target_id, source_id, loc_kind, loc_start, loc_end, loc_anchor, quote,
                created_by, ai_model, confidence, created_at, updated_at";

fn citations(c: &Connection) -> Result<Vec<Citation>> {
    query_citations(c, &format!("SELECT {CITATION_COLUMNS} FROM citations ORDER BY created_at, id"), [])
}

/// 一個分頁的全部出處（目標是分頁裡的節點或關係，或來源屬於這個分頁）。
pub fn citations_of_tab(c: &Connection, tab_id: &str) -> Result<Vec<Citation>> {
    query_citations(
        c,
        &format!(
            "SELECT {CITATION_COLUMNS} FROM citations
             WHERE target_id IN (SELECT id FROM nodes WHERE tab_id = ?1)
                OR target_id IN (SELECT id FROM relations WHERE tab_id = ?1)
                OR source_id IN (SELECT id FROM sources WHERE tab_id = ?1)
             ORDER BY created_at, id"
        ),
        [tab_id],
    )
}

pub fn insert_citations(c: &Connection, list: &[Citation]) -> Result<()> {
    for ct in list {
        c.execute(
            &format!("INSERT OR REPLACE INTO citations ({CITATION_COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)"),
            params![
                ct.id, ct.target_kind, ct.target_id, ct.source_id, ct.loc_kind, ct.loc_start, ct.loc_end, ct.loc_anchor, ct.quote,
                ct.created_by, ct.ai_model, ct.confidence, ct.created_at, ct.updated_at
            ],
        )?;
    }
    Ok(())
}

fn query_citations<P: rusqlite::Params>(c: &Connection, sql: &str, p: P) -> Result<Vec<Citation>> {
    let mut st = c.prepare(sql)?;
    let rows = st.query_map(p, |r| {
        Ok(Citation {
            id: r.get(0)?,
            target_kind: r.get(1)?,
            target_id: r.get(2)?,
            source_id: r.get(3)?,
            loc_kind: r.get(4)?,
            loc_start: r.get(5)?,
            loc_end: r.get(6)?,
            loc_anchor: r.get(7)?,
            quote: r.get(8)?,
            created_by: r.get(9)?,
            ai_model: r.get(10)?,
            confidence: r.get(11)?,
            created_at: r.get(12)?,
            updated_at: r.get(13)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// 鎖定分頁的密文（tab_secrets），原樣匯出。
pub fn secrets(c: &Connection) -> Result<Vec<serde_json::Value>> {
    let mut st = c.prepare("SELECT tab_id, nonce, ciphertext, aad, updated_at FROM tab_secrets ORDER BY tab_id")?;
    let rows = st.query_map([], |r| {
        Ok(serde_json::json!({
            "tab_id": r.get::<_, String>(0)?, "nonce": r.get::<_, String>(1)?, "ciphertext": r.get::<_, String>(2)?,
            "aad": r.get::<_, String>(3)?, "updated_at": r.get::<_, i64>(4)?,
        }))
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// 把整個知識庫（未鎖定的部分）匯出成 v4 格式。
pub fn export_all(c: &Connection, app_version: &str) -> Result<ExportFile> {
    let tab_list = tabs::list(c)?;
    let mut out = ExportFile {
        format: FORMAT.into(),
        version: VERSION,
        exported_at: now_ms(),
        app_version: app_version.into(),
        scope: SCOPE_FULL.into(),
        active_tab: meta::get(c, meta::ACTIVE_TAB)?,
        crypto: None,
        types: types(c)?,
        tabs: tab_list.clone(),
        tab_secrets: Vec::new(),
        nodes: Vec::new(),
        relations: Vec::new(),
        sources: Vec::new(),
        attachments: Vec::new(),
        citations: citations(c)?,
        chats: Vec::new(),
        chat_messages: Vec::new(),
        kb_entries: kb::list(c)?,
    };
    for t in &tab_list {
        let (cl, ml) = chats::of_tab(c, &t.id)?;
        out.chats.extend(cl);
        out.chat_messages.extend(ml);
        out.nodes.extend(nodes::list(c, &t.id)?);
        out.relations.extend(relations::list(c, &t.id)?);
        out.sources.extend(attachments::sources_of_tab(c, &t.id)?);
        out.attachments.extend(attachments::attachments_of_tab(c, &t.id)?);
    }
    Ok(out)
}

/// 只匯出挑選的分頁（檔案管理器的選範圍匯出，§4 的 scope = tabs）：不含個人知識庫；
/// 鎖定分頁的密文由呼叫端另外放（這裡只處理一般資料表裡的明文）。
pub fn export_tabs(c: &Connection, ids: &HashSet<String>, app_version: &str) -> Result<ExportFile> {
    let mut f = export_all(c, app_version)?;
    f.scope = SCOPE_TABS.into();
    only_tabs(&mut f, ids);
    f.kb_entries.clear();
    f.active_tab = f.tabs.first().map(|t| t.id.clone());
    Ok(f)
}

/// 只留下這些分頁與屬於它們的資料（其他分頁的資料一起拿掉，不當成壞掉的資料列）
fn only_tabs(f: &mut ExportFile, ids: &HashSet<String>) {
    f.tabs.retain(|t| ids.contains(&t.id));
    let keep = |t: &String| ids.contains(t);
    f.nodes.retain(|n| keep(&n.tab_id));
    f.relations.retain(|r| keep(&r.tab_id));
    f.sources.retain(|s| keep(&s.tab_id));
    f.chats.retain(|h| keep(&h.tab_id));
    let nodes: HashSet<&str> = f.nodes.iter().map(|n| n.id.as_str()).collect();
    let rels: HashSet<&str> = f.relations.iter().map(|r| r.id.as_str()).collect();
    let chat_ids: HashSet<&str> = f.chats.iter().map(|h| h.id.as_str()).collect();
    f.attachments.retain(|a| nodes.contains(a.node_id.as_str()));
    f.citations.retain(|ct| nodes.contains(ct.target_id.as_str()) || rels.contains(ct.target_id.as_str()));
    f.chat_messages.retain(|m| chat_ids.contains(m.chat_id.as_str()));
    f.tab_secrets.retain(|s| s.get("tab_id").and_then(|v| v.as_str()).is_some_and(|t| ids.contains(t)));
}

/// 每一筆資料換新的 id、參照跟著換（加入分頁時用，匯回同一個知識庫也不會撞到原本的資料）。
/// 對話來源（kind = chat）的 uri 是對話 id，一起換；找不到對應的參照維持原值，交給匯入時的檢查略過。
/// keep_tabs：分頁保留原本的 id（增量匯入用：同一份備份再匯入一次時，才認得出已經加入過）。
pub fn renew_ids(f: &ExportFile, keep_tabs: bool) -> ExportFile {
    let mut out = f.clone();
    let mut map: HashMap<String, String> = HashMap::new();
    let ids = f.tabs.iter().filter(|_| !keep_tabs).map(|t| &t.id)
        .chain(f.nodes.iter().map(|n| &n.id))
        .chain(f.relations.iter().map(|r| &r.id))
        .chain(f.sources.iter().map(|s| &s.id))
        .chain(f.attachments.iter().map(|a| &a.id))
        .chain(f.citations.iter().map(|ct| &ct.id))
        .chain(f.chats.iter().map(|h| &h.id))
        .chain(f.chat_messages.iter().map(|m| &m.id));
    for id in ids {
        map.entry(id.clone()).or_insert_with(new_id);
    }
    let re = |s: &mut String| {
        if let Some(n) = map.get(s.as_str()) {
            *s = n.clone();
        }
    };
    for t in &mut out.tabs {
        re(&mut t.id);
    }
    for n in &mut out.nodes {
        re(&mut n.id);
        re(&mut n.tab_id);
    }
    for r in &mut out.relations {
        re(&mut r.id);
        re(&mut r.tab_id);
        re(&mut r.from_id);
        re(&mut r.to_id);
    }
    for s in &mut out.sources {
        re(&mut s.id);
        re(&mut s.tab_id);
        if s.kind == "chat" {
            if let Some(u) = s.uri.as_mut() {
                re(u);
            }
        }
    }
    for a in &mut out.attachments {
        re(&mut a.id);
        re(&mut a.node_id);
        re(&mut a.source_id);
    }
    for ct in &mut out.citations {
        re(&mut ct.id);
        re(&mut ct.target_id);
        re(&mut ct.source_id);
    }
    for h in &mut out.chats {
        re(&mut h.id);
        re(&mut h.tab_id);
        if let Some(n) = h.node_id.as_mut() {
            re(n);
        }
    }
    for m in &mut out.chat_messages {
        re(&mut m.id);
        re(&mut m.chat_id);
    }
    for s in &mut out.tab_secrets {
        if let Some(id) = s.get("tab_id").and_then(|v| v.as_str()).and_then(|v| map.get(v)).cloned() {
            s["tab_id"] = serde_json::Value::String(id);
        }
    }
    if let Some(a) = out.active_tab.as_mut() {
        re(a);
    }
    out
}

/// 匯入方式：取代整個知識庫（完整備份）、把分頁加在最後面（單張圖、挑選的分頁），
/// 或增量匯入（完整備份裡知識庫還沒有的分頁才加入，§5.6）。
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Replace,
    Append,
    Merge,
}

/// 在匯入的交易裡執行的函式（金鑰資訊、重新加密由 lock 模組提供）
pub type InTx<'a> = &'a dyn Fn(&Connection) -> Result<()>;
pub type SealTab<'a> = &'a dyn Fn(&Connection, &str) -> Result<()>;

/// 檔案裡的加密分頁怎麼處理（docs/data-format.md §5.7）。金鑰與加解密都在 lock 模組，這裡只拿到要在交易裡呼叫的函式。
pub enum Secrets<'a> {
    /// 略過，寫進報告
    Skip,
    /// 取代匯入：密文原樣寫回，金鑰資訊（備份當時的密碼）由 restore 在同一個交易裡寫入
    Keep { restore: InTx<'a> },
    /// 加入、增量匯入：tabs（檔案裡的分頁 id）已經解密成明文放進檔案；寫入後由 seal 在同一個交易裡重新加密。
    /// restore：目前的知識庫沒有密碼、沿用備份的密碼時，先寫入備份的金鑰資訊
    Reseal { tabs: HashSet<String>, seal: SealTab<'a>, restore: Option<InTx<'a>> },
}

/// 把 v4 資料寫進知識庫（加密分頁略過）。
pub fn apply(c: &Connection, f: &ExportFile, mode: Mode) -> Result<ImportReport> {
    apply_with(c, f, mode, Secrets::Skip)
}

/// 把 v4 資料寫進知識庫。全部在一個交易中完成；參照不存在的資料列略過並記錄原因。
pub fn apply_with(c: &Connection, f: &ExportFile, mode: Mode, secrets: Secrets) -> Result<ImportReport> {
    if f.format != FORMAT || f.version != VERSION {
        return invalid(trf!("不支援的檔案格式（{} v{}）", "Unsupported file format ({} v{})", f.format, f.version));
    }
    let mut rep = ImportReport::default();
    // 增量匯入：知識庫裡已經有的分頁（同一個 id，包括鎖定中的）整個略過；個人知識庫不匯入
    let merged;
    let f = if mode == Mode::Merge {
        let have: HashSet<String> = tabs::list(c)?.into_iter().map(|t| t.id).collect();
        let keep: HashSet<String> = f.tabs.iter().map(|t| t.id.clone()).filter(|id| !have.contains(id)).collect();
        rep.existing = f.tabs.len() - keep.len();
        let mut g = f.clone();
        only_tabs(&mut g, &keep);
        g.kb_entries.clear();
        merged = g;
        &merged
    } else {
        f
    };
    // 要重新加密的分頁在檔案裡的位置（換 id 時順序不變，換完用位置找回新的 id）
    let reseal_at: Vec<usize> = match &secrets {
        Secrets::Reseal { tabs, .. } => f.tabs.iter().enumerate().filter(|(_, t)| tabs.contains(&t.id)).map(|(i, _)| i).collect(),
        _ => Vec::new(),
    };
    // 加入分頁時每筆資料換新的 id（scope = tabs 的檔案可能來自同一個知識庫）
    let renewed;
    let f = if mode != Mode::Replace {
        renewed = renew_ids(f, mode == Mode::Merge);
        &renewed
    } else {
        f
    };
    let reseal: HashSet<String> = reseal_at.iter().map(|&i| f.tabs[i].id.clone()).collect();
    // 還是密文的加密分頁：取代匯入時原樣寫回，其他情況略過
    let secret_of: HashMap<String, &serde_json::Value> =
        f.tab_secrets.iter().filter_map(|s| s.get("tab_id").and_then(|v| v.as_str()).map(|id| (id.to_string(), s))).collect();
    let tx = c.unchecked_transaction()?;

    let mut position: i64 = 0;
    if mode == Mode::Replace {
        for t in ["citations", "attachments", "sources", "relations", "nodes", "tab_zones", "chat_messages", "chats", "tab_secrets", "tabs", "kb_chunks", "kb_entries"] {
            tx.execute(&format!("DELETE FROM {t}"), [])?;
        }
        for t in &f.types {
            tx.execute(
                "INSERT INTO types (key, applies_to, name, directed, color, builtin, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7)
                 ON CONFLICT (key) DO UPDATE SET name = excluded.name, color = excluded.color, updated_at = excluded.updated_at",
                params![t.key, t.applies_to, t.name, t.directed, t.color, t.created_at, t.updated_at],
            )?;
        }
    } else {
        position = tx.query_row("SELECT COALESCE(MAX(position) + 1, 0) FROM tabs", [], |r| r.get(0))?;
    }
    match &secrets {
        Secrets::Keep { restore } if !secret_of.is_empty() => restore(&tx)?,
        Secrets::Reseal { restore: Some(restore), .. } if !reseal.is_empty() => restore(&tx)?,
        _ => {}
    }

    // 分頁
    let mut tab_ids = HashSet::new();
    let mut locked_ids = HashSet::new();
    let mut sorted: Vec<&Tab> = f.tabs.iter().collect();
    sorted.sort_by_key(|t| t.position);
    for t in sorted {
        if let Some(sec) = secret_of.get(&t.id) {
            if !matches!(secrets, Secrets::Keep { .. }) || tab_ids.contains(&t.id) || !locked_ids.insert(t.id.clone()) {
                rep.skipped.push(trf!("加密的分頁「{}」：沒有輸入備份的密碼，沒有匯入", "Encrypted tab “{}”: not imported because the backup password wasn't entered", t.name));
                continue;
            }
            // 取代匯入：分頁列只留名稱與順序，內容是原樣的密文（§3.2）
            let text = |k: &str| sec.get(k).and_then(|v| v.as_str()).unwrap_or_default().to_string();
            let name: String = t.name.trim().chars().take(tabs::NAME_MAX).collect();
            tx.execute(
                "INSERT INTO tabs (id, name, position, locked, file_storage, created_at, updated_at) VALUES (?1, ?2, ?3, 1, ?4, ?5, ?6)",
                params![t.id, if name.is_empty() { tr!("分頁", "Tab").to_string() } else { name }, position, t.file_storage, t.created_at, t.updated_at],
            )?;
            tx.execute(
                "INSERT INTO tab_secrets (tab_id, nonce, ciphertext, aad, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![t.id, text("nonce"), text("ciphertext"), text("aad"), sec.get("updated_at").and_then(|v| v.as_i64()).unwrap_or_else(now_ms)],
            )?;
            position += 1;
            rep.tabs += 1;
            rep.encrypted += 1;
            continue;
        }
        if !tab_ids.insert(t.id.clone()) {
            rep.skipped.push(trf!("分頁「{}」：id 重複", "Tab “{}”: duplicate id", t.name));
            continue;
        }
        if t.locked && !reseal.contains(&t.id) {
            rep.skipped.push(trf!("分頁「{}」原本受保護：已以未加密方式匯入", "Tab “{}” was protected: imported unencrypted", t.name));
        }
        let name: String = t.name.trim().chars().take(tabs::NAME_MAX).collect();
        tx.execute(
            "INSERT INTO tabs (id, name, position, locked, file_storage, anchor_x, anchor_y, camera_x, camera_y, camera_z, created_at, updated_at)
             VALUES (?1, ?2, ?3, 0, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                t.id,
                if name.is_empty() { tr!("分頁", "Tab").to_string() } else { name },
                position,
                t.file_storage,
                t.anchor.x,
                t.anchor.y,
                t.camera.map(|c| c.x),
                t.camera.map(|c| c.y),
                t.camera.map(|c| c.z),
                t.created_at,
                t.updated_at
            ],
        )?;
        position += 1;
        for z in &t.zones {
            tx.execute("INSERT OR REPLACE INTO tab_zones (tab_id, bx, by, color) VALUES (?1, ?2, ?3, ?4)", params![t.id, z.bx, z.by, z.color])?;
        }
        rep.tabs += 1;
    }

    // 節點
    let mut node_tab: HashMap<&str, &str> = HashMap::new();
    for n in &f.nodes {
        if !tab_ids.contains(&n.tab_id) {
            rep.skipped.push(trf!("節點「{}」：所屬分頁不存在", "Node “{}”: its tab doesn't exist", n.title));
            continue;
        }
        if node_tab.contains_key(n.id.as_str()) {
            rep.skipped.push(trf!("節點「{}」：id 重複", "Node “{}”: duplicate id", n.title));
            continue;
        }
        tx.execute(
            "INSERT INTO nodes (id, tab_id, seq, type, title, body, color, x, y, pinned, created_by, ai_model, confidence, created_at, updated_at, status)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
            params![n.id, n.tab_id, n.seq, n.kind, n.title, n.body, n.color, n.x, n.y, n.pinned, n.created_by, n.ai_model, n.confidence, n.created_at, n.updated_at, n.status],
        )?;
        node_tab.insert(&n.id, &n.tab_id);
        rep.nodes += 1;
    }

    // 關係：兩端存在、同分頁、不自連、不重複
    let mut rel_ids = HashSet::new();
    for r in &f.relations {
        let ok = matches!((node_tab.get(r.from_id.as_str()), node_tab.get(r.to_id.as_str())), (Some(a), Some(b)) if a == b && *a == r.tab_id.as_str());
        if !ok || r.from_id == r.to_id {
            rep.skipped.push(tr!("一條關係：兩端節點不存在、不在同一個分頁，或連到自己", "A relation: its nodes are missing, in different tabs, or the same node").into());
            continue;
        }
        let n = tx.execute(
            "INSERT OR IGNORE INTO relations (id, tab_id, from_id, to_id, type, note, created_by, ai_model, confidence, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![r.id, r.tab_id, r.from_id, r.to_id, r.kind, r.note, r.created_by, r.ai_model, r.confidence, r.created_at, r.updated_at],
        )?;
        if n == 0 {
            rep.skipped.push(tr!("一條關係：重複", "A relation: duplicate").into());
            continue;
        }
        rel_ids.insert(r.id.as_str());
        rep.relations += 1;
    }

    // 來源
    let mut source_tab: HashMap<&str, &str> = HashMap::new();
    for s in &f.sources {
        if !tab_ids.contains(&s.tab_id) || source_tab.contains_key(s.id.as_str()) {
            rep.skipped.push(trf!("來源「{}」：所屬分頁不存在或 id 重複", "Source “{}”: its tab doesn't exist, or duplicate id", s.title));
            continue;
        }
        tx.execute(
            "INSERT INTO sources (id, tab_id, kind, uri, storage, stored_name, title, mime, size, sha256, page_count, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
            params![s.id, s.tab_id, s.kind, s.uri, s.storage, s.stored_name, s.title, s.mime, s.size, s.sha256, s.page_count, s.created_at, s.updated_at],
        )?;
        source_tab.insert(&s.id, &s.tab_id);
        rep.sources += 1;
    }

    // 附件：節點與來源都存在，而且在同一個分頁
    for a in &f.attachments {
        let ok = matches!((node_tab.get(a.node_id.as_str()), source_tab.get(a.source_id.as_str())), (Some(x), Some(y)) if x == y);
        if !ok {
            rep.skipped.push(trf!("附件「{}」：節點或來源不存在", "Attachment “{}”: its node or source doesn't exist", a.label));
            continue;
        }
        tx.execute(
            "INSERT OR IGNORE INTO attachments (id, node_id, source_id, label, position, loc_kind, loc_start, loc_end, loc_anchor, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![a.id, a.node_id, a.source_id, a.label, a.position, a.loc_kind, a.loc_start, a.loc_end, a.loc_anchor, a.created_at, a.updated_at],
        )?;
        rep.attachments += 1;
    }

    // 出處：目標（節點或關係）與來源都存在
    for ct in &f.citations {
        let target_ok = match ct.target_kind.as_str() {
            "node" => node_tab.contains_key(ct.target_id.as_str()),
            "relation" => rel_ids.contains(ct.target_id.as_str()),
            // 不認得的目標種類：容忍並保留（§0-6），只要來源存在
            _ => true,
        };
        if !target_ok || !source_tab.contains_key(ct.source_id.as_str()) {
            rep.skipped.push(tr!("一筆出處：目標或來源不存在", "A citation: its target or source doesn't exist").into());
            continue;
        }
        tx.execute(
            "INSERT OR IGNORE INTO citations (id, target_kind, target_id, source_id, loc_kind, loc_start, loc_end, loc_anchor, quote,
                                              created_by, ai_model, confidence, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
            params![
                ct.id, ct.target_kind, ct.target_id, ct.source_id, ct.loc_kind, ct.loc_start, ct.loc_end, ct.loc_anchor, ct.quote,
                ct.created_by, ct.ai_model, ct.confidence, ct.created_at, ct.updated_at
            ],
        )?;
        rep.citations += 1;
    }

    // 對話：所屬分頁存在；訊息只寫屬於成功匯入的對話的
    let mut chat_ids = HashSet::new();
    let mut ok_chats = Vec::new();
    for ch in &f.chats {
        if !tab_ids.contains(&ch.tab_id) || !chat_ids.insert(ch.id.as_str()) {
            rep.skipped.push(trf!("對話「{}」：所屬分頁不存在或 id 重複", "Chat “{}”: its tab doesn't exist, or duplicate id", ch.title));
            continue;
        }
        ok_chats.push(ch.clone());
    }
    let orphan = f.chat_messages.iter().filter(|m| !chat_ids.contains(m.chat_id.as_str())).count();
    if orphan > 0 {
        rep.skipped.push(trf!("{} 則對話訊息：所屬對話不存在", "{} chat messages: their chat doesn't exist", orphan));
    }
    chats::insert_all(&tx, &ok_chats, &f.chat_messages)?;
    rep.chats = ok_chats.len();

    // 個人知識庫：只有取代整個知識庫（完整備份）才寫入；加入單張圖時略過
    if mode == Mode::Replace {
        rep.kb_entries = kb::insert_all(&tx, &f.kb_entries)?;
    }

    // 解密過的加密分頁：寫入後在同一個交易裡重新加密（明文不會留在資料表裡）
    if let Secrets::Reseal { seal, .. } = &secrets {
        for id in &reseal {
            if tab_ids.contains(id) {
                seal(&tx, id)?;
                rep.encrypted += 1;
            }
        }
    }

    // 目前分頁：完整備份用檔案裡的設定；加入分頁時切到第一個新分頁
    let active = match mode {
        Mode::Replace => f.active_tab.clone().filter(|id| tab_ids.contains(id) || locked_ids.contains(id)),
        Mode::Append | Mode::Merge => f.tabs.first().map(|t| t.id.clone()).filter(|id| tab_ids.contains(id)),
    };
    if let Some(id) = active {
        meta::set(&tx, meta::ACTIVE_TAB, &id)?;
    }
    tx.commit()?;
    tabs::ensure_default(c)?;
    Ok(rep)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::attachments::NewAttachment;
    use crate::store::nodes::NewNode;
    use crate::store::open_in_memory;

    fn sample(c: &Connection) -> String {
        let t = tabs::ensure_default(c).unwrap();
        let ch = chats::create(c, &t, "討論").unwrap();
        chats::append(c, &ch.id, "user", "問", None, &[]).unwrap();
        chats::append(c, &ch.id, "assistant", "答", Some("m"), &[]).unwrap();
        let a = nodes::create(c, &NewNode { title: "甲".into(), ..NewNode::at(&t, 0.0, 0.0) }).unwrap();
        let b = nodes::create(c, &NewNode::at(&t, 1.0, 0.0)).unwrap();
        relations::create(c, &a.id, &b.id, "related").unwrap();
        tabs::set_zone(c, &t, 0, 0, Some("#00e5ff")).unwrap();
        attachments::add(
            c,
            &NewAttachment {
                node_id: a.id.clone(),
                label: "報告".into(),
                kind: "file".into(),
                uri: r"C:\a.pdf".into(),
                title: "a.pdf".into(),
                loc_kind: "page".into(),
                loc_start: Some(3.0),
                loc_end: None,
                loc_anchor: None,
            },
        )
        .unwrap();
        t
    }

    #[test]
    fn export_then_replace_round_trips() {
        let c = open_in_memory().unwrap();
        sample(&c);
        tabs::create(&c, "第二頁").unwrap();
        kb::upsert_node(&c, "t", "n", "N-01", "收藏", "想保存的內容").unwrap();
        let before = export_all(&c, "test").unwrap();
        assert_eq!(before.kb_entries.len(), 1);
        assert_eq!((before.tabs.len(), before.nodes.len(), before.attachments.len()), (2, 2, 1));

        let other = open_in_memory().unwrap();
        tabs::ensure_default(&other).unwrap();
        let rep = apply(&other, &before, Mode::Replace).unwrap();
        assert!(rep.skipped.is_empty(), "{:?}", rep.skipped);
        let after = export_all(&other, "test").unwrap();
        assert_eq!(after.tabs, before.tabs);
        assert_eq!(after.nodes, before.nodes);
        assert_eq!(after.relations, before.relations);
        assert_eq!(after.sources, before.sources);
        assert_eq!(after.attachments, before.attachments);
        assert_eq!(after.active_tab, before.active_tab);
        assert_eq!((after.chats.len(), after.chat_messages.len()), (1, 2));
        assert_eq!(after.chats, before.chats);
        assert_eq!(after.chat_messages, before.chat_messages);
        // 個人知識庫的條目跟著完整備份；段落重新切好、向量要重建
        assert_eq!((after.kb_entries.clone(), rep.kb_entries), (before.kb_entries.clone(), 1));
        assert_eq!(kb::pending_count(&other, "m").unwrap(), 1);
        // 加入單張圖時不寫知識庫
        let third = open_in_memory().unwrap();
        assert_eq!(apply(&third, &before, Mode::Append).unwrap().kb_entries, 0);
        assert_eq!(rep.chats, 1);
    }

    #[test]
    fn append_adds_tab_after_existing_ones() {
        let c = open_in_memory().unwrap();
        let first = tabs::ensure_default(&c).unwrap();
        let src = open_in_memory().unwrap();
        sample(&src);
        let mut f = export_all(&src, "test").unwrap();
        f.tabs[0].name = "匯入".into();
        let rep = apply(&c, &f, Mode::Append).unwrap();
        assert_eq!(rep.tabs, 1);
        let list = tabs::list(&c).unwrap();
        assert_eq!(list.iter().map(|t| t.name.as_str()).collect::<Vec<_>>(), vec!["我的筆記", "匯入"]);
        assert_eq!(list[1].position, 1);
        assert_ne!(meta::get(&c, meta::ACTIVE_TAB).unwrap().unwrap(), first);
    }

    #[test]
    fn export_tabs_can_be_appended_back_into_the_same_vault() {
        let c = open_in_memory().unwrap();
        let t = sample(&c);
        let other = tabs::create(&c, "別的").unwrap().id;
        nodes::create(&c, &NewNode::at(&other, 0.0, 0.0)).unwrap();
        let f = export_tabs(&c, &HashSet::from([t.clone()]), "test").unwrap();
        assert_eq!((f.scope.as_str(), f.tabs.len(), f.nodes.len(), f.chats.len()), (SCOPE_TABS, 1, 2, 1));
        assert!(f.kb_entries.is_empty());
        let rep = apply(&c, &f, Mode::Append).unwrap();
        assert_eq!((rep.tabs, rep.nodes, rep.relations, rep.attachments, rep.chats), (1, 2, 1, 1, 1));
        assert!(rep.skipped.is_empty(), "{:?}", rep.skipped);
        let list = tabs::list(&c).unwrap();
        assert_eq!(list.len(), 3);
        let copy = &list[2];
        assert_ne!(copy.id, t);
        assert_eq!(nodes::list(&c, &t).unwrap().len(), 2, "原本的分頁不受影響");
        assert_eq!(nodes::list(&c, &copy.id).unwrap().len(), 2);
        assert_eq!(chats::of_tab(&c, &copy.id).unwrap().1.len(), 2);
    }

    #[test]
    fn merge_adds_only_tabs_the_vault_does_not_have() {
        let c = open_in_memory().unwrap();
        let t = sample(&c);
        let backup = export_all(&c, "test").unwrap();
        // 備份之後：原本的分頁改了內容、另外新增一個分頁
        nodes::create(&c, &NewNode::at(&t, 5.0, 5.0)).unwrap();
        let mine = tabs::create(&c, "之後才建的").unwrap().id;
        // 另一個知識庫的備份：多一個這裡沒有的分頁
        let other = open_in_memory().unwrap();
        let o = tabs::create(&other, "別台電腦").unwrap().id;
        nodes::create(&other, &NewNode::at(&o, 0.0, 0.0)).unwrap();
        let mut f = backup.clone();
        let extra = export_all(&other, "test").unwrap();
        f.tabs.extend(extra.tabs.into_iter().filter(|x| x.id == o));
        f.nodes.extend(extra.nodes);

        let rep = apply(&c, &f, Mode::Merge).unwrap();
        assert_eq!((rep.existing, rep.tabs, rep.nodes, rep.kb_entries), (1, 1, 1, 0));
        assert!(rep.skipped.is_empty(), "{:?}", rep.skipped);
        let list = tabs::list(&c).unwrap();
        assert_eq!(list.iter().map(|x| x.name.as_str()).collect::<Vec<_>>(), vec!["我的筆記", "之後才建的", "別台電腦"]);
        assert_eq!(nodes::list(&c, &t).unwrap().len(), 3, "已經有的分頁不被覆蓋");
        assert!(list.iter().any(|x| x.id == mine));
        // 再匯入一次：加入過的分頁保留原本的 id，所以全部略過
        let again = apply(&c, &f, Mode::Merge).unwrap();
        assert_eq!((again.existing, again.tabs), (2, 0));
        assert_eq!(tabs::list(&c).unwrap().len(), 3);
    }

    #[test]
    fn old_files_without_scope_are_full_backups() {
        let c = open_in_memory().unwrap();
        sample(&c);
        let mut v = serde_json::to_value(export_all(&c, "test").unwrap()).unwrap();
        v.as_object_mut().unwrap().remove("scope");
        let f: ExportFile = serde_json::from_value(v).unwrap();
        assert_eq!(f.scope, SCOPE_FULL);
    }

    #[test]
    fn skips_broken_rows_and_reports_them() {
        let c = open_in_memory().unwrap();
        sample(&c);
        let mut f = export_all(&c, "test").unwrap();
        let mut orphan = f.nodes[0].clone();
        orphan.id = "orphan".into();
        orphan.tab_id = "missing-tab".into();
        f.nodes.push(orphan);
        let mut self_loop = f.relations[0].clone();
        self_loop.id = "loop".into();
        self_loop.to_id = self_loop.from_id.clone();
        f.relations.push(self_loop);
        f.tabs[0].locked = true;
        let mut lost = f.chat_messages[0].clone();
        lost.id = "lost".into();
        lost.chat_id = "missing-chat".into();
        f.chat_messages.push(lost);
        let rep = apply(&c, &f, Mode::Replace).unwrap();
        assert_eq!((rep.nodes, rep.relations, rep.chats), (2, 1, 1));
        assert_eq!(rep.skipped.len(), 4, "{:?}", rep.skipped);
        assert!(!tabs::list(&c).unwrap()[0].locked);
    }

    #[test]
    fn rejects_unknown_format() {
        let c = open_in_memory().unwrap();
        let mut f = export_all(&c, "test").unwrap();
        f.version = 3;
        assert!(apply(&c, &f, Mode::Replace).is_err());
    }
}

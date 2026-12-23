//! 來源與附件（docs/data-format.md §2.4、§2.5）。
//! 附件 = 節點掛上的來源＋位置；同一個分頁裡相同的來源（kind + uri）共用一筆。

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use super::error::{invalid, Error, Result};
use super::{new_id, nodes, now_ms};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Source {
    pub id: String,
    pub tab_id: String,
    pub kind: String,
    pub uri: Option<String>,
    pub storage: String,
    pub stored_name: Option<String>,
    pub title: String,
    pub mime: Option<String>,
    pub size: Option<i64>,
    pub sha256: Option<String>,
    pub page_count: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Attachment {
    pub id: String,
    pub node_id: String,
    pub source_id: String,
    pub label: String,
    pub position: i64,
    pub loc_kind: String,
    pub loc_start: Option<f64>,
    pub loc_end: Option<f64>,
    pub loc_anchor: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

/// 新增附件時由前端解析好的內容。
#[derive(Debug, Clone, Deserialize)]
pub struct NewAttachment {
    pub node_id: String,
    #[serde(default)]
    pub label: String,
    pub kind: String,
    pub uri: String,
    pub title: String,
    pub loc_kind: String,
    pub loc_start: Option<f64>,
    pub loc_end: Option<f64>,
    pub loc_anchor: Option<String>,
}

pub(crate) const SOURCE_COLUMNS: &str =
    "id, tab_id, kind, uri, storage, stored_name, title, mime, size, sha256, page_count, created_at, updated_at";
pub(crate) const ATTACHMENT_COLUMNS: &str =
    "id, node_id, source_id, label, position, loc_kind, loc_start, loc_end, loc_anchor, created_at, updated_at";

fn source_row(r: &Row) -> rusqlite::Result<Source> {
    Ok(Source {
        id: r.get(0)?,
        tab_id: r.get(1)?,
        kind: r.get(2)?,
        uri: r.get(3)?,
        storage: r.get(4)?,
        stored_name: r.get(5)?,
        title: r.get(6)?,
        mime: r.get(7)?,
        size: r.get(8)?,
        sha256: r.get(9)?,
        page_count: r.get(10)?,
        created_at: r.get(11)?,
        updated_at: r.get(12)?,
    })
}

fn attachment_row(r: &Row) -> rusqlite::Result<Attachment> {
    Ok(Attachment {
        id: r.get(0)?,
        node_id: r.get(1)?,
        source_id: r.get(2)?,
        label: r.get(3)?,
        position: r.get(4)?,
        loc_kind: r.get(5)?,
        loc_start: r.get(6)?,
        loc_end: r.get(7)?,
        loc_anchor: r.get(8)?,
        created_at: r.get(9)?,
        updated_at: r.get(10)?,
    })
}

pub fn sources_of_tab(c: &Connection, tab_id: &str) -> Result<Vec<Source>> {
    let mut st = c.prepare(&format!("SELECT {SOURCE_COLUMNS} FROM sources WHERE tab_id = ?1 ORDER BY created_at, id"))?;
    let rows = st.query_map([tab_id], source_row)?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn attachments_of_tab(c: &Connection, tab_id: &str) -> Result<Vec<Attachment>> {
    let cols = ATTACHMENT_COLUMNS.split(", ").map(|col| format!("a.{col}")).collect::<Vec<_>>().join(", ");
    let mut st = c.prepare(&format!(
        "SELECT {cols} FROM attachments a JOIN nodes n ON n.id = a.node_id WHERE n.tab_id = ?1 ORDER BY a.node_id, a.position"
    ))?;
    let rows = st.query_map([tab_id], attachment_row)?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn get_source(c: &Connection, id: &str) -> Result<Source> {
    c.query_row(&format!("SELECT {SOURCE_COLUMNS} FROM sources WHERE id = ?1"), [id], source_row)
        .optional()?
        .ok_or(Error::NotFound(tr!("來源", "Source")))
}

pub fn get(c: &Connection, id: &str) -> Result<Attachment> {
    c.query_row(&format!("SELECT {ATTACHMENT_COLUMNS} FROM attachments WHERE id = ?1"), [id], attachment_row)
        .optional()?
        .ok_or(Error::NotFound(tr!("附件", "Attachment")))
}

/// 新增附件：同分頁裡已經有相同 kind + uri 的來源就共用，否則建立新來源（只記錄路徑）。
/// 回傳（附件、來源）。
pub fn add(c: &Connection, a: &NewAttachment) -> Result<(Attachment, Source)> {
    if a.uri.trim().is_empty() {
        return invalid(tr!("路徑不能是空的", "The path can't be empty"));
    }
    // chat：對話節點指向的對話紀錄（uri 是對話 id，見 chats::add_nodes）
    if a.kind != "url" && a.kind != "file" && a.kind != "chat" {
        return invalid(trf!("不支援的來源種類：{}", "Unsupported source kind: {}", a.kind));
    }
    let node = nodes::get(c, &a.node_id)?;
    let tx = c.unchecked_transaction()?;
    let now = now_ms();
    let existing: Option<String> = tx
        .query_row(
            "SELECT id FROM sources WHERE tab_id = ?1 AND kind = ?2 AND uri = ?3",
            params![node.tab_id, a.kind, a.uri],
            |r| r.get(0),
        )
        .optional()?;
    let source_id = match existing {
        Some(id) => id,
        None => {
            let id = new_id();
            tx.execute(
                "INSERT INTO sources (id, tab_id, kind, uri, storage, title, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, 'external', ?5, ?6, ?6)",
                params![id, node.tab_id, a.kind, a.uri, a.title, now],
            )?;
            id
        }
    };
    let position: i64 =
        tx.query_row("SELECT COALESCE(MAX(position) + 1, 0) FROM attachments WHERE node_id = ?1", [&a.node_id], |r| r.get(0))?;
    let id = new_id();
    tx.execute(
        "INSERT INTO attachments (id, node_id, source_id, label, position, loc_kind, loc_start, loc_end, loc_anchor, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)",
        params![id, a.node_id, source_id, a.label, position, a.loc_kind, a.loc_start, a.loc_end, a.loc_anchor, now],
    )?;
    tx.commit()?;
    Ok((get(c, &id)?, get_source(c, &source_id)?))
}

/// 移除附件；來源若已經沒有任何附件或出處引用，一併刪除。
pub fn remove(c: &Connection, id: &str) -> Result<()> {
    let a = get(c, id)?;
    let tx = c.unchecked_transaction()?;
    tx.execute("DELETE FROM attachments WHERE id = ?1", [id])?;
    delete_orphan_source(&tx, &a.source_id)?;
    tx.commit()?;
    Ok(())
}

pub(crate) fn delete_orphan_source(c: &Connection, source_id: &str) -> Result<()> {
    c.execute(
        "DELETE FROM sources WHERE id = ?1
           AND NOT EXISTS (SELECT 1 FROM attachments WHERE source_id = ?1)
           AND NOT EXISTS (SELECT 1 FROM citations WHERE source_id = ?1)",
        [source_id],
    )?;
    Ok(())
}

/// 開啟附件時要交給作業系統的目標。
#[derive(Debug, Clone, PartialEq)]
pub enum OpenTarget {
    Url(String),
    Path(String),
}

/// 開啟、讀取本機檔案前先確認還在。不在時直接交給系統開啟，Windows 會跳出自己的錯誤框，
/// 關掉後只回「操作被使用者取消」，看不出是檔案不見了。
pub fn ensure_exists(path: &str) -> Result<()> {
    if std::path::Path::new(path).exists() {
        return Ok(());
    }
    Err(Error::Invalid(trf!(
        "找不到檔案「{}」：可能被搬走、改名或刪除。可以移除這個附件，再從新的位置加回來",
        "File not found: “{}”. It may have been moved, renamed or deleted; remove this attachment and add it again from its new location",
        path
    )))
}

const TIME_PARAM_HOSTS: [&str; 3] = ["youtube.com", "youtu.be", "bilibili.com"];

/// 依附件的來源與位置組出要開啟的目標。
/// 網址會加上位置（PDF 的 #page=N、影片的時間、網頁錨點）；本機檔案目前只能開啟檔案本身。
pub fn open_target(c: &Connection, id: &str) -> Result<OpenTarget> {
    let a = get(c, id)?;
    let s = get_source(c, &a.source_id)?;
    let uri = s.uri.clone().ok_or_else(|| Error::Invalid(tr!("這個來源還沒有指定檔案位置", "No file location set for this source").into()))?;
    if s.kind == "file" {
        return Ok(OpenTarget::Path(uri));
    }
    Ok(OpenTarget::Url(with_location(&uri, &a)))
}

fn with_location(uri: &str, a: &Attachment) -> String {
    match (a.loc_kind.as_str(), a.loc_start, a.loc_anchor.as_deref()) {
        ("page", Some(p), _) => format!("{uri}#page={}", p as i64),
        ("time", Some(t), _) => {
            let host_is_video = uri
                .split("://")
                .nth(1)
                .and_then(|rest| rest.split('/').next())
                .map(|h| {
                    let h = h.trim_start_matches("www.").trim_start_matches("m.");
                    TIME_PARAM_HOSTS.iter().any(|d| h == *d || h.ends_with(&format!(".{d}")))
                })
                .unwrap_or(false);
            if host_is_video {
                let sep = if uri.contains('?') { '&' } else { '?' };
                format!("{uri}{sep}t={}", t as i64)
            } else {
                format!("{uri}#t={}", t as i64)
            }
        }
        ("anchor", _, Some(anchor)) => format!("{uri}#{anchor}"),
        _ => uri.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::nodes::NewNode;
    use crate::store::{open_in_memory, tabs};

    #[test]
    fn ensure_exists_names_the_missing_file() {
        assert!(ensure_exists(env!("CARGO_MANIFEST_DIR")).is_ok());
        let err = ensure_exists("C:\\nope\\gone.pdf").unwrap_err().to_string();
        assert!(err.contains("gone.pdf"), "{err}");
    }

    fn new(node_id: &str, kind: &str, uri: &str, loc_kind: &str, loc_start: Option<f64>) -> NewAttachment {
        NewAttachment {
            node_id: node_id.into(),
            label: String::new(),
            kind: kind.into(),
            uri: uri.into(),
            title: "t".into(),
            loc_kind: loc_kind.into(),
            loc_start,
            loc_end: None,
            loc_anchor: None,
        }
    }

    #[test]
    fn same_uri_shares_source_and_orphan_is_removed() {
        let c = open_in_memory().unwrap();
        let t = tabs::ensure_default(&c).unwrap();
        let n = nodes::create(&c, &NewNode::at(&t, 0.0, 0.0)).unwrap();
        let (a1, s1) = add(&c, &new(&n.id, "file", "C:\\a.pdf", "page", Some(3.0))).unwrap();
        let (a2, s2) = add(&c, &new(&n.id, "file", "C:\\a.pdf", "page", Some(12.0))).unwrap();
        assert_eq!(s1.id, s2.id);
        assert_eq!((a1.position, a2.position), (0, 1));
        assert_eq!(attachments_of_tab(&c, &t).unwrap().len(), 2);
        remove(&c, &a1.id).unwrap();
        assert_eq!(sources_of_tab(&c, &t).unwrap().len(), 1);
        remove(&c, &a2.id).unwrap();
        assert!(sources_of_tab(&c, &t).unwrap().is_empty());
    }

    #[test]
    fn deleting_node_removes_orphan_sources_but_keeps_shared_ones() {
        let c = open_in_memory().unwrap();
        let t = tabs::ensure_default(&c).unwrap();
        let a = nodes::create(&c, &NewNode::at(&t, 0.0, 0.0)).unwrap();
        let b = nodes::create(&c, &NewNode::at(&t, 1.0, 0.0)).unwrap();
        add(&c, &new(&a.id, "file", "C:\\shared.pdf", "none", None)).unwrap();
        add(&c, &new(&b.id, "file", "C:\\shared.pdf", "none", None)).unwrap();
        add(&c, &new(&a.id, "url", "https://only-a.example", "none", None)).unwrap();
        nodes::delete(&c, &a.id).unwrap();
        let left: Vec<_> = sources_of_tab(&c, &t).unwrap().into_iter().map(|s| s.uri.unwrap()).collect();
        assert_eq!(left, vec!["C:\\shared.pdf".to_string()]);
    }

    #[test]
    fn open_target_adds_location() {
        let c = open_in_memory().unwrap();
        let t = tabs::ensure_default(&c).unwrap();
        let n = nodes::create(&c, &NewNode::at(&t, 0.0, 0.0)).unwrap();
        let open = |kind: &str, uri: &str, loc: &str, start: Option<f64>| {
            let (a, _) = add(&c, &new(&n.id, kind, uri, loc, start)).unwrap();
            open_target(&c, &a.id).unwrap()
        };
        assert_eq!(open("url", "https://x.org/a.pdf", "page", Some(3.0)), OpenTarget::Url("https://x.org/a.pdf#page=3".into()));
        assert_eq!(open("url", "https://www.youtube.com/watch?v=abc", "time", Some(90.0)), OpenTarget::Url("https://www.youtube.com/watch?v=abc&t=90".into()));
        assert_eq!(open("url", "https://x.org/v.mp4", "time", Some(5.0)), OpenTarget::Url("https://x.org/v.mp4#t=5".into()));
        assert_eq!(open("file", "C:\\a.pdf", "page", Some(3.0)), OpenTarget::Path("C:\\a.pdf".into()));
    }

    #[test]
    fn rejects_bad_input() {
        let c = open_in_memory().unwrap();
        let t = tabs::ensure_default(&c).unwrap();
        let n = nodes::create(&c, &NewNode::at(&t, 0.0, 0.0)).unwrap();
        assert!(add(&c, &new(&n.id, "file", "  ", "none", None)).is_err());
        assert!(add(&c, &new(&n.id, "ftp", "x", "none", None)).is_err());
        assert!(add(&c, &new("missing", "url", "https://x", "none", None)).is_err());
    }
}

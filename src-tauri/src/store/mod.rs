//! 資料存取層：知識庫的 SQLite 讀寫全部集中在這裡。
//! 結構與規則依照 docs/data-format.md。

pub mod attachments;
pub mod carry;
pub mod chats;
pub mod content;
pub mod duplicate;
pub mod kb;
pub mod library;
pub(crate) mod error;
pub mod merge;
pub mod meta;
pub mod nodes;
pub mod relations;
pub mod search;
mod schema;
pub mod tabs;
pub mod transfer;
#[cfg(test)]
mod upgrade_tests;

use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::Connection;

pub use error::{Error, Result};

/// 開啟（必要時建立）知識庫資料庫，並升級到目前的結構版本。
pub fn open(path: &Path) -> Result<Connection> {
    let c = Connection::open(path)?;
    c.query_row("PRAGMA journal_mode = WAL", [], |_| Ok(()))?;
    // 刪除資料時用零覆蓋，上鎖後被刪掉的明文不會留在檔案的空頁裡（§3.2）
    c.pragma_update(None, "secure_delete", "ON")?;
    backup_before_upgrade(&c, path)?;
    configure(&c)?;
    Ok(c)
}

/// 已經有資料的知識庫要升級結構前，先完整複製一份到同一個資料夾的 `backups/`，
/// 升級真的出錯時還有退路。複製不成功（例如磁碟滿了）就不升級，原本的資料不動。
fn backup_before_upgrade(c: &Connection, path: &Path) -> Result<Option<PathBuf>> {
    let v: i32 = c.pragma_query_value(None, "user_version", |r| r.get(0))?;
    if v == 0 || v >= schema::CURRENT {
        return Ok(None);
    }
    let dir = path.parent().unwrap_or(Path::new(".")).join("backups");
    let file = dir.join(format!("vault-v{v}-before-upgrade-{}.db", now_ms()));
    let fail = |e: &dyn std::fmt::Display| {
        Error::Invalid(trf!(
            "知識庫要升級成新版本，但升級前的備份失敗（{e}）。原本的資料沒有變動；請確認磁碟空間與資料夾權限後再開啟。",
            "The vault needs an upgrade, but the backup before upgrading failed ({e}). Your data hasn't been changed; check disk space and folder permissions, then open the app again."
        ))
    };
    std::fs::create_dir_all(&dir).map_err(|e| fail(&e))?;
    // VACUUM INTO 會連同還在 WAL 裡的修改一起寫成一個完整的資料庫檔
    c.execute("VACUUM INTO ?1", [file.to_string_lossy()]).map_err(|e| fail(&e))?;
    Ok(Some(file))
}

/// 開一個全新的記憶體資料庫（解鎖分頁的明文放在這裡；測試也用它）。
pub fn open_in_memory() -> Result<Connection> {
    let c = Connection::open_in_memory()?;
    configure(&c)?;
    Ok(c)
}

fn configure(c: &Connection) -> Result<()> {
    // 暫存資料不落地，避免鎖定分頁的明文寫到磁碟上（§3.2）
    c.pragma_update(None, "temp_store", "MEMORY")?;
    schema::migrate(c)
}

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

pub(crate) fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// 顏色必須是 `#rrggbb`，存成小寫。
pub(crate) fn normalize_color(color: Option<&str>) -> Result<Option<String>> {
    match color {
        None => Ok(None),
        Some(c) if c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|ch| ch.is_ascii_hexdigit()) => {
            Ok(Some(c.to_ascii_lowercase()))
        }
        Some(c) => error::invalid(trf!("顏色格式不正確：{c}", "Invalid color: {c}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_database_has_current_version_and_builtin_types() {
        let c = open_in_memory().unwrap();
        let v: i32 = c.pragma_query_value(None, "user_version", |r| r.get(0)).unwrap();
        assert_eq!(v, schema::CURRENT);
        let n: i64 = c.query_row("SELECT COUNT(*) FROM types WHERE builtin = 1", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 13);
    }

    #[test]
    fn upgrades_v1_database_with_chat_tables() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(include_str!("schema.sql")).unwrap();
        c.pragma_update(None, "user_version", 1).unwrap();
        schema::migrate(&c).unwrap();
        let n: i64 = c.query_row("SELECT COUNT(*) FROM chats", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 0);
        let files: i64 = c.query_row("SELECT COUNT(*) FROM types WHERE key = 'file' AND builtin = 1", [], |r| r.get(0)).unwrap();
        assert_eq!(files, 1);
        let v: i32 = c.pragma_query_value(None, "user_version", |r| r.get(0)).unwrap();
        assert_eq!(v, schema::CURRENT);
    }

    #[test]
    fn v4_renumbers_file_nodes_on_their_own() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(include_str!("schema.sql")).unwrap();
        c.pragma_update(None, "user_version", 1).unwrap();
        c.execute_batch(include_str!("schema_v2.sql")).unwrap();
        c.execute_batch(include_str!("schema_v3.sql")).unwrap();
        c.pragma_update(None, "user_version", 3).unwrap();
        c.execute("INSERT INTO tabs (id, name, position, created_at, updated_at) VALUES ('t', 'T', 0, 0, 0)", []).unwrap();
        for (id, seq, kind) in [("a", 1, "note"), ("b", 2, "file"), ("c", 3, "note"), ("d", 4, "file")] {
            c.execute(
                "INSERT INTO nodes (id, tab_id, seq, type, title, body, x, y, pinned, created_by, created_at, updated_at) VALUES (?1, 't', ?2, ?3, '', '', 0, 0, 0, 'human', 0, 0)",
                rusqlite::params![id, seq, kind],
            )
            .unwrap();
        }
        schema::migrate(&c).unwrap();
        let seqs: Vec<(String, i64)> = c
            .prepare("SELECT id, seq FROM nodes ORDER BY id")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        assert_eq!(seqs, vec![("a".into(), 1), ("b".into(), 1), ("c".into(), 3), ("d".into(), 2)]);
    }

    #[test]
    fn migrate_twice_is_harmless() {
        let c = open_in_memory().unwrap();
        schema::migrate(&c).unwrap();
    }

    #[test]
    fn refuses_newer_database() {
        let c = open_in_memory().unwrap();
        c.pragma_update(None, "user_version", schema::CURRENT + 1).unwrap();
        assert!(matches!(schema::migrate(&c), Err(Error::Invalid(_))));
    }

    #[test]
    fn normalize_color_rules() {
        assert_eq!(normalize_color(Some("#00E5FF")).unwrap(), Some("#00e5ff".into()));
        assert_eq!(normalize_color(None).unwrap(), None);
        assert!(normalize_color(Some("red")).is_err());
        assert!(normalize_color(Some("#12345g")).is_err());
    }
}

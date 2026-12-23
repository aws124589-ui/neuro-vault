//! 分頁（docs/data-format.md §2.1）。

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use super::error::{invalid, Error, Result};
use super::{meta, new_id, normalize_color, now_ms};

pub const NAME_MAX: usize = 24;
/** 第一次啟動時建立的分頁名稱（跟著設定的語言） */
pub fn default_name() -> &'static str {
    tr!("我的筆記", "My notes")
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Camera {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Zone {
    pub bx: i64,
    pub by: i64,
    pub color: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Tab {
    pub id: String,
    pub name: String,
    pub position: i64,
    pub locked: bool,
    pub file_storage: String,
    pub anchor: Point,
    pub camera: Option<Camera>,
    #[serde(default)]
    pub zones: Vec<Zone>,
    pub created_at: i64,
    pub updated_at: i64,
}

const COLUMNS: &str =
    "id, name, position, locked, file_storage, anchor_x, anchor_y, camera_x, camera_y, camera_z, created_at, updated_at";

fn from_row(r: &Row) -> rusqlite::Result<Tab> {
    let camera = match (r.get::<_, Option<f64>>(7)?, r.get::<_, Option<f64>>(8)?, r.get::<_, Option<f64>>(9)?) {
        (Some(x), Some(y), Some(z)) => Some(Camera { x, y, z }),
        _ => None,
    };
    Ok(Tab {
        id: r.get(0)?,
        name: r.get(1)?,
        position: r.get(2)?,
        locked: r.get(3)?,
        file_storage: r.get(4)?,
        anchor: Point { x: r.get(5)?, y: r.get(6)? },
        camera,
        zones: Vec::new(),
        created_at: r.get(10)?,
        updated_at: r.get(11)?,
    })
}

fn zones_of(c: &Connection, tab_id: &str) -> Result<Vec<Zone>> {
    let mut st = c.prepare("SELECT bx, by, color FROM tab_zones WHERE tab_id = ?1 ORDER BY by, bx")?;
    let rows = st.query_map([tab_id], |r| Ok(Zone { bx: r.get(0)?, by: r.get(1)?, color: r.get(2)? }))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn clean_name(name: &str) -> Result<String> {
    let name = name.trim();
    if name.is_empty() {
        return invalid(tr!("分頁名稱不能是空的", "The tab name can't be empty"));
    }
    Ok(name.chars().take(NAME_MAX).collect())
}

/// 依 position 排序列出所有分頁。
pub fn list(c: &Connection) -> Result<Vec<Tab>> {
    let mut st = c.prepare(&format!("SELECT {COLUMNS} FROM tabs ORDER BY position"))?;
    let mut tabs = st.query_map([], from_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
    for t in &mut tabs {
        t.zones = zones_of(c, &t.id)?;
    }
    Ok(tabs)
}

/// 每個分頁的節點數（分頁列顯示用；是推算值，不儲存）。
pub fn node_counts(c: &Connection) -> Result<Vec<(String, i64)>> {
    let mut st = c.prepare(
        "SELECT t.id, COUNT(n.id) FROM tabs t LEFT JOIN nodes n ON n.tab_id = t.id GROUP BY t.id",
    )?;
    let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// 分頁的統計（分頁管理視窗用）
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TabStats {
    pub id: String,
    pub nodes: i64,
    pub links: i64,
    /// 節點標題與內文的字數
    pub chars: i64,
    /// 文字內容（節點、連結備註、對話）的位元組數，加上複製進知識庫的檔案大小
    pub bytes: i64,
    pub chats: i64,
    /// 最後修改時間：分頁、節點、連結、對話裡最新的一個
    pub edited_at: i64,
}

/// 每個分頁的統計
pub fn stats(c: &Connection) -> Result<Vec<TabStats>> {
    let mut st = c.prepare(
        "SELECT t.id,
           (SELECT COUNT(*) FROM nodes n WHERE n.tab_id = t.id),
           (SELECT COUNT(*) FROM relations r WHERE r.tab_id = t.id),
           (SELECT COALESCE(SUM(length(n.title) + length(n.body)), 0) FROM nodes n WHERE n.tab_id = t.id),
           (SELECT COALESCE(SUM(length(CAST(n.title AS BLOB)) + length(CAST(n.body AS BLOB))), 0) FROM nodes n WHERE n.tab_id = t.id)
             + (SELECT COALESCE(SUM(length(CAST(r.note AS BLOB))), 0) FROM relations r WHERE r.tab_id = t.id)
             + (SELECT COALESCE(SUM(length(CAST(m.content AS BLOB))), 0) FROM chat_messages m JOIN chats h ON h.id = m.chat_id WHERE h.tab_id = t.id)
             + (SELECT COALESCE(SUM(s.size), 0) FROM sources s WHERE s.tab_id = t.id AND s.storage = 'vault'),
           (SELECT COUNT(*) FROM chats h WHERE h.tab_id = t.id),
           MAX(t.updated_at,
               COALESCE((SELECT MAX(n.updated_at) FROM nodes n WHERE n.tab_id = t.id), 0),
               COALESCE((SELECT MAX(r.updated_at) FROM relations r WHERE r.tab_id = t.id), 0),
               COALESCE((SELECT MAX(h.updated_at) FROM chats h WHERE h.tab_id = t.id), 0))
         FROM tabs t",
    )?;
    let rows = st.query_map([], |r| {
        Ok(TabStats { id: r.get(0)?, nodes: r.get(1)?, links: r.get(2)?, chars: r.get(3)?, bytes: r.get(4)?, chats: r.get(5)?, edited_at: r.get(6)? })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn get(c: &Connection, id: &str) -> Result<Tab> {
    let mut t = c
        .query_row(&format!("SELECT {COLUMNS} FROM tabs WHERE id = ?1"), [id], from_row)
        .optional()?
        .ok_or(Error::NotFound(tr!("分頁", "Tab")))?;
    t.zones = zones_of(c, id)?;
    Ok(t)
}

/// 在最後面新增一個分頁。
pub fn create(c: &Connection, name: &str) -> Result<Tab> {
    let name = clean_name(name)?;
    let now = now_ms();
    let id = new_id();
    let position: i64 = c.query_row("SELECT COALESCE(MAX(position) + 1, 0) FROM tabs", [], |r| r.get(0))?;
    c.execute(
        "INSERT INTO tabs (id, name, position, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)",
        params![id, name, position, now],
    )?;
    get(c, &id)
}

/// 確保至少有一個分頁，並確保「目前分頁」指向存在的分頁。回傳目前分頁的 id。
pub fn ensure_default(c: &Connection) -> Result<String> {
    let first: Option<String> = c.query_row("SELECT id FROM tabs ORDER BY position LIMIT 1", [], |r| r.get(0)).optional()?;
    let first = match first {
        Some(id) => id,
        None => create(c, default_name())?.id,
    };
    let active = meta::get(c, meta::ACTIVE_TAB)?;
    let valid = match &active {
        Some(id) => c.query_row("SELECT 1 FROM tabs WHERE id = ?1", [id], |_| Ok(())).optional()?.is_some(),
        None => false,
    };
    if valid {
        Ok(active.unwrap())
    } else {
        meta::set(c, meta::ACTIVE_TAB, &first)?;
        Ok(first)
    }
}

pub fn rename(c: &Connection, id: &str, name: &str) -> Result<Tab> {
    let name = clean_name(name)?;
    let n = c.execute("UPDATE tabs SET name = ?2, updated_at = ?3 WHERE id = ?1", params![id, name, now_ms()])?;
    if n == 0 {
        return Err(Error::NotFound(tr!("分頁", "Tab")));
    }
    get(c, id)
}

/// 把分頁移到指定的位置（從 0 開始），其他分頁依序往後排。
pub fn move_to(c: &Connection, id: &str, index: usize) -> Result<()> {
    let tx = c.unchecked_transaction()?;
    let mut ids: Vec<String> = {
        let mut st = tx.prepare("SELECT id FROM tabs ORDER BY position")?;
        let rows = st.query_map([], |r| r.get(0))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let from = ids.iter().position(|x| x == id).ok_or(Error::NotFound(tr!("分頁", "Tab")))?;
    let moved = ids.remove(from);
    ids.insert(index.min(ids.len()), moved);
    for (i, tid) in ids.iter().enumerate() {
        tx.execute("UPDATE tabs SET position = ?2 WHERE id = ?1", params![tid, i as i64])?;
    }
    tx.commit()?;
    Ok(())
}

/// 刪除分頁與其中的全部內容。至少要保留一個分頁。
/// 如果刪掉的是目前分頁，改成指向它前一個分頁。
pub fn delete(c: &Connection, id: &str) -> Result<()> {
    let tx = c.unchecked_transaction()?;
    let position: i64 = tx
        .query_row("SELECT position FROM tabs WHERE id = ?1", [id], |r| r.get(0))
        .optional()?
        .ok_or(Error::NotFound(tr!("分頁", "Tab")))?;
    let count: i64 = tx.query_row("SELECT COUNT(*) FROM tabs", [], |r| r.get(0))?;
    if count <= 1 {
        return invalid(tr!("至少要保留一個分頁", "At least one tab must remain"));
    }
    purge(&tx, id)?;
    tx.execute("UPDATE tabs SET position = position - 1 WHERE position > ?1", [position])?;
    if meta::get(&tx, meta::ACTIVE_TAB)?.as_deref() == Some(id) {
        let next: String = tx.query_row(
            "SELECT id FROM tabs ORDER BY ABS(position - (?1 - 1)), position LIMIT 1",
            [position],
            |r| r.get(0),
        )?;
        meta::set(&tx, meta::ACTIVE_TAB, &next)?;
    }
    tx.commit()?;
    Ok(())
}

/// 刪掉分頁與它的全部內容，不做任何檢查（呼叫端負責交易與規則）。
/// 也用在解鎖分頁的記憶體資料庫：重新上鎖時把明文清掉。
pub fn purge(c: &Connection, id: &str) -> Result<()> {
    for sql in [
        "DELETE FROM citations WHERE target_id IN (SELECT id FROM nodes WHERE tab_id = ?1)
            OR target_id IN (SELECT id FROM relations WHERE tab_id = ?1)
            OR source_id IN (SELECT id FROM sources WHERE tab_id = ?1)",
        "DELETE FROM attachments WHERE node_id IN (SELECT id FROM nodes WHERE tab_id = ?1)
            OR source_id IN (SELECT id FROM sources WHERE tab_id = ?1)",
        "DELETE FROM relations WHERE tab_id = ?1",
        "DELETE FROM nodes WHERE tab_id = ?1",
        "DELETE FROM sources WHERE tab_id = ?1",
        "DELETE FROM tab_zones WHERE tab_id = ?1",
        "DELETE FROM chat_messages WHERE chat_id IN (SELECT id FROM chats WHERE tab_id = ?1)",
        "DELETE FROM chats WHERE tab_id = ?1",
        "DELETE FROM tab_secrets WHERE tab_id = ?1",
        "DELETE FROM tabs WHERE id = ?1",
    ] {
        c.execute(sql, [id])?;
    }
    Ok(())
}

/// 記住分頁上次的視角。
pub fn set_camera(c: &Connection, id: &str, cam: Camera) -> Result<()> {
    let n = c.execute(
        "UPDATE tabs SET camera_x = ?2, camera_y = ?3, camera_z = ?4 WHERE id = ?1",
        params![id, cam.x, cam.y, cam.z],
    )?;
    if n == 0 {
        return Err(Error::NotFound(tr!("分頁", "Tab")));
    }
    Ok(())
}

/// 設定或清除一個區塊的顏色（color 為 None 時清除）。
pub fn set_zone(c: &Connection, id: &str, bx: i64, by: i64, color: Option<&str>) -> Result<()> {
    get(c, id)?;
    match normalize_color(color)? {
        Some(col) => c.execute(
            "INSERT INTO tab_zones (tab_id, bx, by, color) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (tab_id, bx, by) DO UPDATE SET color = excluded.color",
            params![id, bx, by, col],
        )?,
        None => c.execute("DELETE FROM tab_zones WHERE tab_id = ?1 AND bx = ?2 AND by = ?3", params![id, bx, by])?,
    };
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{nodes, open_in_memory, relations};

    fn names(c: &Connection) -> Vec<String> {
        list(c).unwrap().into_iter().map(|t| t.name).collect()
    }

    #[test]
    fn stats_count_nodes_links_chars_and_chats() {
        let c = open_in_memory().unwrap();
        let t = create(&c, "A").unwrap();
        let empty = create(&c, "B").unwrap();
        let mut n = nodes::NewNode::at(&t.id, 0.0, 0.0);
        n.title = "蘋果".into();
        n.body = "abc".into();
        let a = nodes::create(&c, &n).unwrap();
        let b = nodes::create(&c, &nodes::NewNode::at(&t.id, 1.0, 0.0)).unwrap();
        relations::create(&c, &a.id, &b.id, "related").unwrap();
        let chat = crate::store::chats::create(&c, &t.id, "x").unwrap();
        crate::store::chats::append(&c, &chat.id, "user", "嗨", None, &[]).unwrap();
        let all = stats(&c).unwrap();
        let s = all.iter().find(|s| s.id == t.id).unwrap();
        assert_eq!((s.nodes, s.links, s.chars, s.chats), (2, 1, 5, 1));
        // 「蘋果」6 位元組＋abc 3＋「嗨」3
        assert_eq!(s.bytes, 12);
        assert!(s.edited_at >= t.created_at);
        let e = all.iter().find(|s| s.id == empty.id).unwrap();
        assert_eq!((e.nodes, e.links, e.chars, e.bytes, e.chats), (0, 0, 0, 0, 0));
    }

    #[test]
    fn ensure_default_creates_one_tab_once() {
        let c = open_in_memory().unwrap();
        let a = ensure_default(&c).unwrap();
        let b = ensure_default(&c).unwrap();
        assert_eq!(a, b);
        assert_eq!(names(&c), vec![default_name()]);
    }

    #[test]
    fn create_appends_and_trims_name() {
        let c = open_in_memory().unwrap();
        create(&c, "A").unwrap();
        let t = create(&c, "  一二三四五六七八九十一二三四五六七八九十一二三四五六  ").unwrap();
        assert_eq!(t.position, 1);
        assert_eq!(t.name.chars().count(), NAME_MAX);
        assert!(create(&c, "   ").is_err());
    }

    #[test]
    fn move_to_reorders() {
        let c = open_in_memory().unwrap();
        let a = create(&c, "A").unwrap();
        create(&c, "B").unwrap();
        create(&c, "C").unwrap();
        move_to(&c, &a.id, 2).unwrap();
        assert_eq!(names(&c), vec!["B", "C", "A"]);
        let positions: Vec<i64> = list(&c).unwrap().iter().map(|t| t.position).collect();
        assert_eq!(positions, vec![0, 1, 2]);
    }

    #[test]
    fn delete_keeps_at_least_one_tab() {
        let c = open_in_memory().unwrap();
        let id = ensure_default(&c).unwrap();
        assert!(matches!(delete(&c, &id), Err(Error::Invalid(_))));
    }

    #[test]
    fn delete_removes_content_and_moves_active() {
        let c = open_in_memory().unwrap();
        let a = create(&c, "A").unwrap();
        let b = create(&c, "B").unwrap();
        meta::set(&c, meta::ACTIVE_TAB, &b.id).unwrap();
        let n1 = nodes::create(&c, &nodes::NewNode::at(&b.id, 0.0, 0.0)).unwrap();
        let n2 = nodes::create(&c, &nodes::NewNode::at(&b.id, 10.0, 0.0)).unwrap();
        relations::create(&c, &n1.id, &n2.id, "related").unwrap();
        let keep = nodes::create(&c, &nodes::NewNode::at(&a.id, 0.0, 0.0)).unwrap();
        set_zone(&c, &b.id, 0, 0, Some("#00e5ff")).unwrap();

        delete(&c, &b.id).unwrap();

        assert_eq!(names(&c), vec!["A"]);
        assert_eq!(meta::get(&c, meta::ACTIVE_TAB).unwrap(), Some(a.id.clone()));
        assert_eq!(node_counts(&c).unwrap(), vec![(a.id.clone(), 1)]);
        assert_eq!(nodes::list(&c, &a.id).unwrap()[0].id, keep.id);
        let rels: i64 = c.query_row("SELECT COUNT(*) FROM relations", [], |r| r.get(0)).unwrap();
        let zones: i64 = c.query_row("SELECT COUNT(*) FROM tab_zones", [], |r| r.get(0)).unwrap();
        assert_eq!((rels, zones), (0, 0));
    }

    #[test]
    fn camera_and_zones_round_trip() {
        let c = open_in_memory().unwrap();
        let t = create(&c, "A").unwrap();
        assert_eq!(t.camera, None);
        set_camera(&c, &t.id, Camera { x: 1.0, y: 2.0, z: 1.5 }).unwrap();
        set_zone(&c, &t.id, -1, 2, Some("#FF3EA5")).unwrap();
        let t = get(&c, &t.id).unwrap();
        assert_eq!(t.camera, Some(Camera { x: 1.0, y: 2.0, z: 1.5 }));
        assert_eq!(t.zones, vec![Zone { bx: -1, by: 2, color: "#ff3ea5".into() }]);
        set_zone(&c, &t.id, -1, 2, None).unwrap();
        assert!(get(&c, &t.id).unwrap().zones.is_empty());
    }
}

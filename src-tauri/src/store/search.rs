//! 全域搜尋：在所有未鎖定的分頁裡，找標題、內文或附件（名稱、路徑）含有關鍵字的節點。
//! 排序與摘要由前端處理，這裡只負責找出符合的節點。

use rusqlite::{params, Connection};
use serde::Serialize;

use super::error::Result;

/// 最多回傳幾筆（前端排序後只顯示前 60 筆）。
const MAX_ROWS: i64 = 500;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SearchHit {
    pub tab_id: String,
    pub tab_name: String,
    pub tab_position: i64,
    pub node_id: String,
    pub seq: i64,
    pub title: String,
    pub body: String,
    pub color: Option<String>,
    /// 附件的名稱與路徑，用空白串起來（前端判斷是否只在附件中找到）
    pub docs: String,
}

/// 不分英文大小寫。空白關鍵字回傳空結果。
/// include_locked：也搜尋鎖定的分頁（只用在解鎖分頁的記憶體資料庫）。
pub fn search(c: &Connection, query: &str, include_locked: bool) -> Result<Vec<SearchHit>> {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Ok(Vec::new());
    }
    let mut st = c.prepare(
        "SELECT t.id, t.name, t.position, n.id, n.seq, n.title, n.body, n.color,
                COALESCE((SELECT group_concat(a.label || ' ' || COALESCE(s.title, '') || ' ' || COALESCE(s.uri, ''), ' ')
                          FROM attachments a JOIN sources s ON s.id = a.source_id WHERE a.node_id = n.id), '') AS docs
         FROM nodes n JOIN tabs t ON t.id = n.tab_id
         WHERE (?3 OR t.locked = 0)
           AND (instr(lower(n.title), ?1) > 0 OR instr(lower(n.body), ?1) > 0 OR instr(lower(docs), ?1) > 0)
         ORDER BY t.position, n.seq
         LIMIT ?2",
    )?;
    let rows = st.query_map(params![q, MAX_ROWS, include_locked], |r| {
        Ok(SearchHit {
            tab_id: r.get(0)?,
            tab_name: r.get(1)?,
            tab_position: r.get(2)?,
            node_id: r.get(3)?,
            seq: r.get(4)?,
            title: r.get(5)?,
            body: r.get(6)?,
            color: r.get(7)?,
            docs: r.get(8)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::nodes::{self, NewNode};
    use crate::store::{open_in_memory, tabs};

    #[test]
    fn finds_in_title_and_body_across_tabs_ignoring_case() {
        let c = open_in_memory().unwrap();
        let a = tabs::ensure_default(&c).unwrap();
        let b = tabs::create(&c, "第二頁").unwrap().id;
        nodes::create(&c, &NewNode { title: "Deep Learning".into(), ..NewNode::at(&a, 0.0, 0.0) }).unwrap();
        nodes::create(&c, &NewNode { body: "關於 deep 的筆記".into(), ..NewNode::at(&b, 0.0, 0.0) }).unwrap();
        nodes::create(&c, &NewNode { title: "無關".into(), ..NewNode::at(&b, 0.0, 0.0) }).unwrap();
        let hits = search(&c, "  DEEP ", false).unwrap();
        assert_eq!(hits.len(), 2);
        assert_eq!(hits[0].tab_id, a);
        assert_eq!(hits[1].tab_name, "第二頁");
        assert!(search(&c, "", false).unwrap().is_empty());
    }

    #[test]
    fn skips_locked_tabs() {
        let c = open_in_memory().unwrap();
        let a = tabs::ensure_default(&c).unwrap();
        nodes::create(&c, &NewNode { title: "秘密".into(), ..NewNode::at(&a, 0.0, 0.0) }).unwrap();
        c.execute("UPDATE tabs SET locked = 1 WHERE id = ?1", [&a]).unwrap();
        assert!(search(&c, "秘密", false).unwrap().is_empty());
        assert_eq!(search(&c, "秘密", true).unwrap().len(), 1);
    }
}

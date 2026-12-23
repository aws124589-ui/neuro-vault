//! 關係（docs/data-format.md §2.3）。

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

/// 關係的來源：人工建立，或接受 AI 的建議（記錄模型、理由與信心程度）。
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Origin {
    #[serde(default)]
    pub created_by: Option<String>,
    #[serde(default)]
    pub ai_model: Option<String>,
    #[serde(default)]
    pub note: Option<String>,
    #[serde(default)]
    pub confidence: Option<f64>,
}

use super::error::{invalid, Error, Result};
use super::{new_id, nodes, now_ms};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Relation {
    pub id: String,
    pub tab_id: String,
    pub from_id: String,
    pub to_id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub note: String,
    pub created_by: String,
    pub ai_model: Option<String>,
    pub confidence: Option<f64>,
    pub created_at: i64,
    pub updated_at: i64,
}

const COLUMNS: &str = "id, tab_id, from_id, to_id, type, note, created_by, ai_model, confidence, created_at, updated_at";

fn from_row(r: &Row) -> rusqlite::Result<Relation> {
    Ok(Relation {
        id: r.get(0)?,
        tab_id: r.get(1)?,
        from_id: r.get(2)?,
        to_id: r.get(3)?,
        kind: r.get(4)?,
        note: r.get(5)?,
        created_by: r.get(6)?,
        ai_model: r.get(7)?,
        confidence: r.get(8)?,
        created_at: r.get(9)?,
        updated_at: r.get(10)?,
    })
}

pub fn list(c: &Connection, tab_id: &str) -> Result<Vec<Relation>> {
    let mut st = c.prepare(&format!("SELECT {COLUMNS} FROM relations WHERE tab_id = ?1 ORDER BY created_at, id"))?;
    let rows = st.query_map([tab_id], from_row)?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn get(c: &Connection, id: &str) -> Result<Relation> {
    c.query_row(&format!("SELECT {COLUMNS} FROM relations WHERE id = ?1"), [id], from_row)
        .optional()?
        .ok_or(Error::NotFound(tr!("關係", "Relation")))
}

/// 查詢關係類型是否有方向；不是關係類型時回傳錯誤。
fn directed(c: &Connection, kind: &str) -> Result<bool> {
    c.query_row("SELECT directed FROM types WHERE key = ?1 AND applies_to = 'relation'", [kind], |r| r.get(0))
        .optional()?
        .ok_or_else(|| Error::Invalid(trf!("沒有「{kind}」這種關係類型", "There's no relation type “{kind}”")))
}

/// 建立人工關係。兩端必須在同一個分頁；無方向的類型會把兩端按 id 排序，確保只存一筆。
/// 建立人工關係（測試用；指令都走 create_with）。
#[cfg(test)]
pub fn create(c: &Connection, from_id: &str, to_id: &str, kind: &str) -> Result<Relation> {
    create_with(c, from_id, to_id, kind, &Origin::default())
}

/// 建立關係並記錄來源。信心程度會限制在 0～1。
pub fn create_with(c: &Connection, from_id: &str, to_id: &str, kind: &str, origin: &Origin) -> Result<Relation> {
    if from_id == to_id {
        return invalid(tr!("節點不能連到自己", "A node can't link to itself"));
    }
    let a = nodes::get(c, from_id)?;
    let b = nodes::get(c, to_id)?;
    if a.tab_id != b.tab_id {
        return invalid(tr!("只能連結同一個分頁裡的節點", "Only nodes in the same tab can be linked"));
    }
    let (from, to) = if directed(c, kind)? || from_id < to_id { (from_id, to_id) } else { (to_id, from_id) };
    let id = new_id();
    let now = now_ms();
    let res = c.execute(
        "INSERT INTO relations (id, tab_id, from_id, to_id, type, note, created_by, ai_model, confidence, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)",
        params![
            id,
            a.tab_id,
            from,
            to,
            kind,
            origin.note.clone().unwrap_or_default(),
            origin.created_by.clone().unwrap_or_else(|| "human".into()),
            origin.ai_model,
            origin.confidence.map(|v| v.clamp(0.0, 1.0)),
            now
        ],
    );
    match res {
        Err(rusqlite::Error::SqliteFailure(e, _)) if e.code == rusqlite::ErrorCode::ConstraintViolation => {
            invalid(tr!("這兩個節點之間已經有這種關係", "These two nodes already have this relation"))
        }
        Err(e) => Err(e.into()),
        Ok(_) => get(c, &id),
    }
}

/// 一次要建立的一條關係（向量連結等整批建立用）
#[derive(Debug, Clone, Deserialize)]
pub struct NewRelation {
    pub from_id: String,
    pub to_id: String,
    #[serde(default)]
    pub origin: Origin,
}

/// 整批建立關係（同一個交易）：已經有同樣關係、連到自己的直接略過，不算錯誤。回傳實際建立的關係。
pub fn create_many(c: &Connection, items: &[NewRelation], kind: &str) -> Result<Vec<Relation>> {
    let tx = c.unchecked_transaction()?;
    let mut out = Vec::with_capacity(items.len());
    for it in items {
        match create_with(&tx, &it.from_id, &it.to_id, kind, &it.origin) {
            Ok(r) => out.push(r),
            Err(Error::Invalid(_)) => continue,
            Err(e) => return Err(e),
        }
    }
    tx.commit()?;
    Ok(out)
}

/// 改關係類型（§2.3）：同一筆關係（出處跟著）換成 kind。有方向的類型以 from_id 那一端當起點
/// （必須是原本兩端之一）；無方向的類型兩端按 id 排序。和其他關係撞到時拒絕。
pub fn retype(c: &Connection, id: &str, kind: &str, from_id: &str) -> Result<Relation> {
    let r = get(c, id)?;
    let to_id = if from_id == r.from_id {
        r.to_id.clone()
    } else if from_id == r.to_id {
        r.from_id.clone()
    } else {
        return invalid(tr!("起點必須是這條關係的一端", "The start must be one end of this relation"));
    };
    let (from, to) = if directed(c, kind)? || from_id < to_id.as_str() { (from_id, to_id.as_str()) } else { (to_id.as_str(), from_id) };
    let res = c.execute("UPDATE relations SET type = ?2, from_id = ?3, to_id = ?4, updated_at = ?5 WHERE id = ?1", params![id, kind, from, to, now_ms()]);
    match res {
        Err(rusqlite::Error::SqliteFailure(e, _)) if e.code == rusqlite::ErrorCode::ConstraintViolation => {
            invalid(tr!("這兩個節點之間已經有這種關係", "These two nodes already have this relation"))
        }
        Err(e) => Err(e.into()),
        Ok(_) => get(c, id),
    }
}

/// 刪除關係，連帶刪除它的出處。
pub fn delete(c: &Connection, id: &str) -> Result<()> {
    let tx = c.unchecked_transaction()?;
    get(&tx, id)?;
    tx.execute("DELETE FROM citations WHERE target_kind = 'relation' AND target_id = ?1", [id])?;
    tx.execute("DELETE FROM relations WHERE id = ?1", [id])?;
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::nodes::NewNode;
    use crate::store::{open_in_memory, tabs};

    #[test]
    fn create_many_skips_duplicates_and_self_links() {
        let (c, _t, a, b) = setup();
        let o = Origin { created_by: Some("ai".into()), ai_model: Some("bge-m3".into()), note: Some("相似".into()), confidence: Some(0.83) };
        let item = |f: &str, t: &str| NewRelation { from_id: f.into(), to_id: t.into(), origin: o.clone() };
        let made = create_many(&c, &[item(&a, &b), item(&b, &a), item(&a, &a)], "related").unwrap();
        assert_eq!(made.len(), 1);
        assert_eq!(made[0].created_by, "ai");
        assert_eq!(made[0].confidence, Some(0.83));
    }

    fn setup() -> (Connection, String, String, String) {
        let c = open_in_memory().unwrap();
        let t = tabs::ensure_default(&c).unwrap();
        let a = nodes::create(&c, &NewNode::at(&t, 0.0, 0.0)).unwrap().id;
        let b = nodes::create(&c, &NewNode::at(&t, 1.0, 0.0)).unwrap().id;
        (c, t, a, b)
    }

    #[test]
    fn undirected_relation_is_stored_once_in_sorted_order() {
        let (c, t, a, b) = setup();
        let r = create(&c, &b, &a, "related").unwrap();
        assert!(r.from_id < r.to_id);
        assert_eq!(r.created_by, "human");
        assert!(matches!(create(&c, &a, &b, "related"), Err(Error::Invalid(_))));
        assert_eq!(list(&c, &t).unwrap().len(), 1);
    }

    #[test]
    fn rejects_self_loop_unknown_type_and_cross_tab() {
        let (c, _, a, b) = setup();
        assert!(create(&c, &a, &a, "related").is_err());
        assert!(create(&c, &a, &b, "causes").is_err());
        assert!(create(&c, &a, &b, "note").is_err());
        let t2 = tabs::create(&c, "B").unwrap().id;
        let x = nodes::create(&c, &NewNode::at(&t2, 0.0, 0.0)).unwrap().id;
        assert!(create(&c, &a, &x, "related").is_err());
    }

    #[test]
    fn records_ai_origin() {
        let (c, _, a, b) = setup();
        let o = Origin { created_by: Some("ai".into()), ai_model: Some("qwen".into()), note: Some("同一主題".into()), confidence: Some(1.7) };
        let r = create_with(&c, &a, &b, "related", &o).unwrap();
        assert_eq!((r.created_by.as_str(), r.ai_model.as_deref(), r.note.as_str(), r.confidence), ("ai", Some("qwen"), "同一主題", Some(1.0)));
    }

    #[test]
    fn retype_keeps_id_and_sets_direction() {
        let (c, t, a, b) = setup();
        let r = create(&c, &a, &b, "related").unwrap();
        // 改成有方向：b 是原因、a 是問題
        let x = retype(&c, &r.id, "cause_of", &b).unwrap();
        assert_eq!((x.id.as_str(), x.kind.as_str(), x.from_id.as_str(), x.to_id.as_str()), (r.id.as_str(), "cause_of", b.as_str(), a.as_str()));
        // 再改成無方向：照 id 排序
        let y = retype(&c, &r.id, "related", &b).unwrap();
        assert!(y.from_id < y.to_id);
        assert!(retype(&c, &r.id, "nope", &a).is_err());
        let other = nodes::create(&c, &NewNode::at(&t, 2.0, 0.0)).unwrap().id;
        assert!(retype(&c, &r.id, "solves", &other).is_err());
        // 撞到已經有的關係
        create(&c, &a, &b, "solves").unwrap();
        assert!(matches!(retype(&c, &r.id, "solves", &a), Err(Error::Invalid(_))));
        assert_eq!(list(&c, &t).unwrap().len(), 2);
    }

    #[test]
    fn delete_removes_relation() {
        let (c, t, a, b) = setup();
        let r = create(&c, &a, &b, "related").unwrap();
        delete(&c, &r.id).unwrap();
        assert!(list(&c, &t).unwrap().is_empty());
        assert!(matches!(delete(&c, &r.id), Err(Error::NotFound(_))));
    }
}

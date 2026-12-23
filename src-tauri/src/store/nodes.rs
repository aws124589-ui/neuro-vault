//! 節點（docs/data-format.md §2.2）。

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Deserializer, Serialize};

use super::error::{Error, Result};
use super::{new_id, normalize_color, now_ms};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Node {
    pub id: String,
    pub tab_id: String,
    pub seq: i64,
    #[serde(rename = "type")]
    pub kind: String,
    pub title: String,
    pub body: String,
    pub color: Option<String>,
    pub x: f64,
    pub y: f64,
    pub pinned: bool,
    /// 狀態（§2.2）：問題與解法才有，null 是預設狀態。舊的備份沒有這個欄位
    #[serde(default)]
    pub status: Option<String>,
    pub created_by: String,
    pub ai_model: Option<String>,
    pub confidence: Option<f64>,
    pub created_at: i64,
    pub updated_at: i64,
}

/// 新增節點時可以指定的欄位；其餘用預設值（人工建立的一般筆記）。
#[derive(Debug, Clone, Deserialize)]
pub struct NewNode {
    pub tab_id: String,
    pub x: f64,
    pub y: f64,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub color: Option<String>,
    /// 由 AI 產生、使用者確認後加入時填模型名稱（created_by 會記成 ai）
    #[serde(default)]
    pub ai_model: Option<String>,
    #[serde(default)]
    pub confidence: Option<f64>,
    /// 節點類型（§2.7），預設是一般筆記
    #[serde(default = "note_kind", rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub status: Option<String>,
}

fn note_kind() -> String {
    "note".into()
}

/// 文件節點：節點本身就是一份檔案，內容不能編輯（§2.7）
pub const FILE_KIND: &str = "file";
/// 對話節點：節點代表分頁裡的一段對話紀錄，內容不能編輯（§2.7）
pub const CHAT_KIND: &str = "chat";
/// 內容不寫在內文裡的類型（文件、對話）：body 固定是空字串
pub const SEALED: [&str; 2] = [FILE_KIND, CHAT_KIND];

/// 有自己編號的類型（§2.2）：程式碼 C-01、文件 D-01、對話 T-01、問題 Q-01；其他類型共用 N 的編號。
/// 和前端的 src/core/node-label.ts 的 PREFIXES 同步。
pub const OWN_SEQ: [&str; 4] = ["code", FILE_KIND, CHAT_KIND, "question"];

/// 有狀態的類型與它們可以寫入的狀態（§2.2；null 是預設狀態，一律可以）
const STATUSES: [(&str, &[&str]); 2] = [("question", &["doing", "solved", "dropped"]), ("solution", &["adopted", "failed"])];

/// 檢查狀態能不能用在這種類型上
fn check_status(kind: &str, status: Option<&str>) -> Result<()> {
    let Some(v) = status else { return Ok(()) };
    if STATUSES.iter().any(|(k, vs)| *k == kind && vs.contains(&v)) {
        return Ok(());
    }
    Err(Error::Invalid(trf!("「{}」不能用在這種節點上", "“{}” can't be used on this kind of node", v)))
}

/// 同分頁、同編號前綴的下一個 seq
fn next_seq(c: &Connection, tab_id: &str, kind: &str) -> Result<i64> {
    let next = |sql: &str, p: &[&dyn rusqlite::ToSql]| c.query_row(sql, p, |r| r.get(0));
    Ok(if OWN_SEQ.contains(&kind) {
        next("SELECT COALESCE(MAX(seq), 0) + 1 FROM nodes WHERE tab_id = ?1 AND type = ?2", &[&tab_id, &kind])?
    } else {
        let own = OWN_SEQ.map(|k| format!("'{k}'")).join(", ");
        next(&format!("SELECT COALESCE(MAX(seq), 0) + 1 FROM nodes WHERE tab_id = ?1 AND type NOT IN ({own})"), &[&tab_id])?
    })
}

#[cfg(test)]
impl NewNode {
    pub fn at(tab_id: &str, x: f64, y: f64) -> Self {
        NewNode { tab_id: tab_id.into(), x, y, title: String::new(), body: String::new(), color: None, ai_model: None, confidence: None, kind: note_kind(), status: None }
    }
}

/// 修改節點：只有出現的欄位會被更新。`color: null` 代表清除顏色。
#[derive(Debug, Clone, Default, Deserialize)]
pub struct NodePatch {
    pub title: Option<String>,
    pub body: Option<String>,
    #[serde(default, deserialize_with = "present")]
    pub color: Option<Option<String>>,
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub pinned: Option<bool>,
    /// 狀態；`null` 代表回到預設狀態
    #[serde(default, deserialize_with = "present")]
    pub status: Option<Option<String>>,
}

/// 讓「欄位不存在」與「欄位是 null」可以區分開來。
fn present<'de, D: Deserializer<'de>>(d: D) -> std::result::Result<Option<Option<String>>, D::Error> {
    Ok(Some(Option::deserialize(d)?))
}

const COLUMNS: &str = "id, tab_id, seq, type, title, body, color, x, y, pinned, created_by, ai_model, confidence, created_at, updated_at, status";

fn from_row(r: &Row) -> rusqlite::Result<Node> {
    Ok(Node {
        id: r.get(0)?,
        tab_id: r.get(1)?,
        seq: r.get(2)?,
        kind: r.get(3)?,
        title: r.get(4)?,
        body: r.get(5)?,
        color: r.get(6)?,
        x: r.get(7)?,
        y: r.get(8)?,
        pinned: r.get(9)?,
        created_by: r.get(10)?,
        ai_model: r.get(11)?,
        confidence: r.get(12)?,
        created_at: r.get(13)?,
        updated_at: r.get(14)?,
        status: r.get(15)?,
    })
}

pub fn list(c: &Connection, tab_id: &str) -> Result<Vec<Node>> {
    let mut st = c.prepare(&format!("SELECT {COLUMNS} FROM nodes WHERE tab_id = ?1 ORDER BY seq"))?;
    let rows = st.query_map([tab_id], from_row)?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn get(c: &Connection, id: &str) -> Result<Node> {
    c.query_row(&format!("SELECT {COLUMNS} FROM nodes WHERE id = ?1"), [id], from_row)
        .optional()?
        .ok_or(Error::NotFound(tr!("節點", "Node")))
}

pub fn create(c: &Connection, n: &NewNode) -> Result<Node> {
    let color = normalize_color(n.color.as_deref())?;
    let tx = c.unchecked_transaction()?;
    tx.query_row("SELECT 1 FROM tabs WHERE id = ?1", [&n.tab_id], |_| Ok(()))
        .optional()?
        .ok_or(Error::NotFound(tr!("分頁", "Tab")))?;
    let known: bool = tx
        .query_row("SELECT 1 FROM types WHERE key = ?1 AND applies_to = 'node'", [&n.kind], |_| Ok(()))
        .optional()?
        .is_some();
    if !known {
        return Err(Error::Invalid(trf!("不認得的節點類型：{}", "Unknown node type: {}", n.kind)));
    }
    check_status(&n.kind, n.status.as_deref())?;
    let body = if SEALED.contains(&n.kind.as_str()) { "" } else { n.body.as_str() };
    let seq = next_seq(&tx, &n.tab_id, &n.kind)?;
    let id = new_id();
    let now = now_ms();
    tx.execute(
        "INSERT INTO nodes (id, tab_id, seq, type, title, body, color, x, y, pinned, created_by, ai_model, confidence, created_at, updated_at, status)
         VALUES (?1, ?2, ?3, ?13, ?4, ?5, ?6, ?7, ?8, 0, ?9, ?10, ?11, ?12, ?12, ?14)",
        params![id, n.tab_id, seq, n.title, body, color, n.x, n.y, if n.ai_model.is_some() { "ai" } else { "human" }, n.ai_model, n.confidence, now, n.kind, n.status],
    )?;
    tx.commit()?;
    get(c, &id)
}

pub fn update(c: &Connection, id: &str, p: &NodePatch) -> Result<Node> {
    let mut n = get(c, id)?;
    if let Some(v) = &p.title {
        n.title = v.clone();
    }
    if let Some(v) = &p.body {
        if n.kind == FILE_KIND && !v.is_empty() {
            return Err(Error::Invalid(tr!("文件節點的內容不能編輯", "A document node's content can't be edited").into()));
        }
        if n.kind == CHAT_KIND && !v.is_empty() {
            return Err(Error::Invalid(tr!("對話節點的內容不能編輯", "A chat node's content can't be edited").into()));
        }
        n.body = v.clone();
    }
    if let Some(v) = &p.color {
        n.color = normalize_color(v.as_deref())?;
    }
    if let Some(v) = p.x {
        n.x = v;
    }
    if let Some(v) = p.y {
        n.y = v;
    }
    if let Some(v) = p.pinned {
        n.pinned = v;
    }
    if let Some(v) = &p.status {
        check_status(&n.kind, v.as_deref())?;
        n.status = v.clone();
    }
    c.execute(
        "UPDATE nodes SET title = ?2, body = ?3, color = ?4, x = ?5, y = ?6, pinned = ?7, status = ?8, updated_at = ?9 WHERE id = ?1",
        params![id, n.title, n.body, n.color, n.x, n.y, n.pinned, n.status, now_ms()],
    )?;
    get(c, id)
}

/// 一次寫回多個節點的位置（力導向排列會持續移動節點，由前端定期整批儲存）。
/// 位置不算內容修改，所以不更新 updated_at；找不到的節點直接略過。
pub fn set_positions(c: &Connection, items: &[(String, f64, f64)]) -> Result<()> {
    let tx = c.unchecked_transaction()?;
    {
        let mut st = tx.prepare("UPDATE nodes SET x = ?2, y = ?3 WHERE id = ?1")?;
        for (id, x, y) in items {
            st.execute(params![id, x, y])?;
        }
    }
    tx.commit()?;
    Ok(())
}

/// 刪除節點，連帶刪除它的關係、附件與出處。
pub fn delete(c: &Connection, id: &str) -> Result<()> {
    let tx = c.unchecked_transaction()?;
    delete_in(&tx, id)?;
    tx.commit()?;
    Ok(())
}

/// 同 delete，但不自己開交易：給已經在交易中的呼叫端（例如背包的移動）使用。
pub fn delete_in(tx: &Connection, id: &str) -> Result<()> {
    get(tx, id)?;
    let sources: Vec<String> = {
        let mut st = tx.prepare("SELECT DISTINCT source_id FROM attachments WHERE node_id = ?1")?;
        let rows = st.query_map([id], |r| r.get(0))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    for sql in [
        "DELETE FROM citations WHERE target_id = ?1
            OR target_id IN (SELECT id FROM relations WHERE from_id = ?1 OR to_id = ?1)",
        "DELETE FROM attachments WHERE node_id = ?1",
        "DELETE FROM relations WHERE from_id = ?1 OR to_id = ?1",
        "DELETE FROM nodes WHERE id = ?1",
    ] {
        tx.execute(sql, [id])?;
    }
    // 已經沒有人引用的來源一併刪除（和移除附件時的規則一致）
    for s in &sources {
        super::attachments::delete_orphan_source(tx, s)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{open_in_memory, relations, tabs};

    fn setup() -> (Connection, String) {
        let c = open_in_memory().unwrap();
        let t = tabs::ensure_default(&c).unwrap();
        (c, t)
    }

    #[test]
    fn create_uses_defaults_and_increments_seq() {
        let (c, t) = setup();
        let a = create(&c, &NewNode::at(&t, 1.0, 2.0)).unwrap();
        let b = create(&c, &NewNode::at(&t, 3.0, 4.0)).unwrap();
        assert_eq!((a.seq, b.seq), (1, 2));
        assert_eq!(a.kind, "note");
        assert_eq!(a.created_by, "human");
        assert_eq!(a.created_at, a.updated_at);
        assert_eq!(list(&c, &t).unwrap().len(), 2);
    }

    #[test]
    fn seq_is_per_tab() {
        let (c, t) = setup();
        let t2 = tabs::create(&c, "B").unwrap().id;
        create(&c, &NewNode::at(&t, 0.0, 0.0)).unwrap();
        assert_eq!(create(&c, &NewNode::at(&t2, 0.0, 0.0)).unwrap().seq, 1);
    }

    #[test]
    fn file_nodes_keep_an_empty_body() {
        let (c, t) = setup();
        let f = create(&c, &NewNode { kind: FILE_KIND.into(), title: "報告.pdf".into(), body: "不該存".into(), ..NewNode::at(&t, 0.0, 0.0) }).unwrap();
        assert_eq!((f.kind.as_str(), f.body.as_str()), ("file", ""));
        assert!(update(&c, &f.id, &NodePatch { body: Some("改內容".into()), ..Default::default() }).is_err());
        assert_eq!(update(&c, &f.id, &NodePatch { title: Some("食譜".into()), ..Default::default() }).unwrap().title, "食譜");
        assert!(create(&c, &NewNode { kind: "related".into(), ..NewNode::at(&t, 0.0, 0.0) }).is_err());
        assert!(create(&c, &NewNode { kind: "nope".into(), ..NewNode::at(&t, 0.0, 0.0) }).is_err());
    }

    #[test]
    fn each_prefix_has_its_own_seq() {
        let (c, t) = setup();
        let kind = |k: &str| NewNode { kind: k.into(), ..NewNode::at(&t, 0.0, 0.0) };
        assert_eq!(create(&c, &kind("note")).unwrap().seq, 1);
        assert_eq!(create(&c, &kind("code")).unwrap().seq, 1);
        assert_eq!(create(&c, &kind("file")).unwrap().seq, 1);
        assert_eq!(create(&c, &kind("code")).unwrap().seq, 2);
        // 文件總覽和筆記共用 N 的編號
        assert_eq!(create(&c, &kind("document")).unwrap().seq, 2);
        assert_eq!(create(&c, &kind("note")).unwrap().seq, 3);
        // 問題是 Q 的編號；原因、解法和筆記共用 N
        assert_eq!(create(&c, &kind("question")).unwrap().seq, 1);
        assert_eq!(create(&c, &kind("cause")).unwrap().seq, 4);
        assert_eq!(create(&c, &kind("question")).unwrap().seq, 2);
    }

    #[test]
    fn status_only_fits_its_kind() {
        let (c, t) = setup();
        let kind = |k: &str| NewNode { kind: k.into(), ..NewNode::at(&t, 0.0, 0.0) };
        let q = create(&c, &kind("question")).unwrap();
        assert_eq!((q.seq, q.status.as_deref()), (1, None)); // 問題有自己的 Q 編號；預設狀態是 null
        let set = |id: &str, v: Option<&str>| update(&c, id, &NodePatch { status: Some(v.map(Into::into)), ..Default::default() });
        assert_eq!(set(&q.id, Some("solved")).unwrap().status.as_deref(), Some("solved"));
        assert!(set(&q.id, Some("failed")).is_err()); // 解法的狀態不能用在問題上
        assert_eq!(set(&q.id, None).unwrap().status, None);
        let s = create(&c, &NewNode { status: Some("failed".into()), ..kind("solution") }).unwrap();
        assert_eq!(s.status.as_deref(), Some("failed"));
        assert!(create(&c, &NewNode { status: Some("doing".into()), ..kind("note") }).is_err());
        assert_eq!(create(&c, &kind("cause")).unwrap().seq, 2); // 解法 N-01 之後；問題不佔 N 的編號
        // 沒有寫 status 的 patch 不動狀態
        assert_eq!(update(&c, &s.id, &NodePatch { title: Some("x".into()), ..Default::default() }).unwrap().status.as_deref(), Some("failed"));
    }

    #[test]
    fn create_requires_existing_tab() {
        let (c, _) = setup();
        assert!(matches!(create(&c, &NewNode::at("nope", 0.0, 0.0)), Err(Error::NotFound(_))));
    }

    #[test]
    fn ai_nodes_record_origin() {
        let (c, t) = setup();
        let ai = create(&c, &NewNode { ai_model: Some("qwen".into()), confidence: Some(0.8), ..NewNode::at(&t, 0.0, 0.0) }).unwrap();
        assert_eq!((ai.created_by.as_str(), ai.ai_model.as_deref(), ai.confidence), ("ai", Some("qwen"), Some(0.8)));
        assert_eq!(create(&c, &NewNode::at(&t, 0.0, 0.0)).unwrap().created_by, "human");
    }

    #[test]
    fn update_only_touches_given_fields() {
        let (c, t) = setup();
        let n = create(&c, &NewNode { color: Some("#00E5FF".into()), ..NewNode::at(&t, 0.0, 0.0) }).unwrap();
        assert_eq!(n.color.as_deref(), Some("#00e5ff"));
        let n = update(&c, &n.id, &NodePatch { title: Some("標題".into()), ..Default::default() }).unwrap();
        assert_eq!(n.title, "標題");
        assert_eq!(n.color.as_deref(), Some("#00e5ff"));
        let n = update(&c, &n.id, &NodePatch { color: Some(None), pinned: Some(true), ..Default::default() }).unwrap();
        assert_eq!(n.color, None);
        assert!(n.pinned);
        assert!(update(&c, &n.id, &NodePatch { color: Some(Some("blue".into())), ..Default::default() }).is_err());
    }

    #[test]
    fn patch_json_distinguishes_missing_and_null_color() {
        let p: NodePatch = serde_json::from_str(r#"{"title":"x"}"#).unwrap();
        assert_eq!(p.color, None);
        let p: NodePatch = serde_json::from_str(r#"{"color":null}"#).unwrap();
        assert_eq!(p.color, Some(None));
    }

    #[test]
    fn set_positions_moves_without_touching_updated_at() {
        let (c, t) = setup();
        let a = create(&c, &NewNode::at(&t, 0.0, 0.0)).unwrap();
        set_positions(&c, &[(a.id.clone(), 12.5, -3.0), ("missing".into(), 1.0, 1.0)]).unwrap();
        let b = get(&c, &a.id).unwrap();
        assert_eq!((b.x, b.y), (12.5, -3.0));
        assert_eq!(b.updated_at, a.updated_at);
    }

    #[test]
    fn delete_cascades_relations() {
        let (c, t) = setup();
        let a = create(&c, &NewNode::at(&t, 0.0, 0.0)).unwrap();
        let b = create(&c, &NewNode::at(&t, 1.0, 0.0)).unwrap();
        let d = create(&c, &NewNode::at(&t, 2.0, 0.0)).unwrap();
        relations::create(&c, &a.id, &b.id, "related").unwrap();
        relations::create(&c, &b.id, &d.id, "related").unwrap();
        delete(&c, &b.id).unwrap();
        assert_eq!(list(&c, &t).unwrap().len(), 2);
        assert!(relations::list(&c, &t).unwrap().is_empty());
    }
}

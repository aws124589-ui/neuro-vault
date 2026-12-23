//! 分頁內容的整批替換，用在復原／重做：把分頁換回某一張快照。

use std::collections::HashSet;

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use super::attachments::{self, Attachment, Source};
use super::error::{invalid, Result};
use super::nodes::Node;
use super::relations::Relation;
use super::tabs::{self, Zone};
use super::transfer::{self, Citation};

/// 一個分頁的可復原內容。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TabContent {
    pub nodes: Vec<Node>,
    pub relations: Vec<Relation>,
    pub zones: Vec<Zone>,
    #[serde(default)]
    pub sources: Vec<Source>,
    #[serde(default)]
    pub attachments: Vec<Attachment>,
    /// 出處（目標是這個分頁的節點或關係）
    #[serde(default)]
    pub citations: Vec<Citation>,
}

/// 把分頁內容換成快照：快照裡沒有的節點與關係會被刪除（連帶刪除附件與出處），
/// 其餘依快照新增或覆寫；區塊顏色整批替換。全部在一個交易中完成。
pub fn replace(c: &Connection, tab_id: &str, content: &TabContent) -> Result<()> {
    let tx = c.unchecked_transaction()?;
    replace_in(&tx, tab_id, content)?;
    tx.commit()?;
    Ok(())
}

/// 同 replace，但不自己開交易：給已經在交易中的呼叫端（例如上鎖／解鎖流程）使用。
pub fn replace_in(c: &Connection, tab_id: &str, content: &TabContent) -> Result<()> {
    tabs::get(c, tab_id)?;
    let node_ids: HashSet<&str> = content.nodes.iter().map(|n| n.id.as_str()).collect();
    if content.nodes.iter().any(|n| n.tab_id != tab_id) || content.relations.iter().any(|r| r.tab_id != tab_id) {
        return invalid(tr!("快照裡有不屬於這個分頁的資料", "The snapshot contains data from another tab"));
    }
    if content.relations.iter().any(|r| !node_ids.contains(r.from_id.as_str()) || !node_ids.contains(r.to_id.as_str())) {
        return invalid(tr!("快照裡的關係指向不存在的節點", "A relation in the snapshot points to a missing node"));
    }
    let source_ids: HashSet<&str> = content.sources.iter().map(|s| s.id.as_str()).collect();
    if content.sources.iter().any(|s| s.tab_id != tab_id) {
        return invalid(tr!("快照裡有不屬於這個分頁的來源", "The snapshot contains a source from another tab"));
    }
    if content.attachments.iter().any(|a| !node_ids.contains(a.node_id.as_str()) || !source_ids.contains(a.source_id.as_str())) {
        return invalid(tr!("快照裡的附件指向不存在的節點或來源", "An attachment in the snapshot points to a missing node or source"));
    }

    let tx = c;
    // 附件整批依快照重建
    tx.execute("DELETE FROM attachments WHERE node_id IN (SELECT id FROM nodes WHERE tab_id = ?1)", [tab_id])?;
    let existing: Vec<String> = {
        let mut st = tx.prepare("SELECT id FROM nodes WHERE tab_id = ?1")?;
        let rows = st.query_map([tab_id], |r| r.get(0))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    for id in existing.iter().filter(|id| !node_ids.contains(id.as_str())) {
        for sql in [
            "DELETE FROM citations WHERE target_id = ?1",
            "DELETE FROM attachments WHERE node_id = ?1",
            "DELETE FROM nodes WHERE id = ?1",
        ] {
            tx.execute(sql, [id])?;
        }
    }
    // 關係先全部清掉再依快照寫回（留下的關係保留原本的 id 與出處）
    let rel_ids: HashSet<&str> = content.relations.iter().map(|r| r.id.as_str()).collect();
    let old_rels: Vec<String> = {
        let mut st = tx.prepare("SELECT id FROM relations WHERE tab_id = ?1")?;
        let rows = st.query_map([tab_id], |r| r.get(0))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    for id in old_rels.iter().filter(|id| !rel_ids.contains(id.as_str())) {
        tx.execute("DELETE FROM citations WHERE target_kind = 'relation' AND target_id = ?1", [id])?;
    }
    tx.execute("DELETE FROM relations WHERE tab_id = ?1", [tab_id])?;

    for n in &content.nodes {
        tx.execute(
            "INSERT INTO nodes (id, tab_id, seq, type, title, body, color, x, y, pinned, created_by, ai_model, confidence, created_at, updated_at, status)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
             ON CONFLICT (id) DO UPDATE SET seq = excluded.seq, type = excluded.type, title = excluded.title,
               body = excluded.body, color = excluded.color, x = excluded.x, y = excluded.y, pinned = excluded.pinned,
               created_by = excluded.created_by, ai_model = excluded.ai_model, confidence = excluded.confidence,
               created_at = excluded.created_at, updated_at = excluded.updated_at, status = excluded.status",
            params![n.id, n.tab_id, n.seq, n.kind, n.title, n.body, n.color, n.x, n.y, n.pinned, n.created_by, n.ai_model, n.confidence, n.created_at, n.updated_at, n.status],
        )?;
    }
    for r in &content.relations {
        tx.execute(
            "INSERT INTO relations (id, tab_id, from_id, to_id, type, note, created_by, ai_model, confidence, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![r.id, r.tab_id, r.from_id, r.to_id, r.kind, r.note, r.created_by, r.ai_model, r.confidence, r.created_at, r.updated_at],
        )?;
    }
    for s in &content.sources {
        tx.execute(
            "INSERT INTO sources (id, tab_id, kind, uri, storage, stored_name, title, mime, size, sha256, page_count, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
             ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, uri = excluded.uri, storage = excluded.storage,
               stored_name = excluded.stored_name, title = excluded.title, mime = excluded.mime, size = excluded.size,
               sha256 = excluded.sha256, page_count = excluded.page_count, updated_at = excluded.updated_at",
            params![s.id, s.tab_id, s.kind, s.uri, s.storage, s.stored_name, s.title, s.mime, s.size, s.sha256, s.page_count, s.created_at, s.updated_at],
        )?;
    }
    for a in &content.attachments {
        tx.execute(
            "INSERT INTO attachments (id, node_id, source_id, label, position, loc_kind, loc_start, loc_end, loc_anchor, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![a.id, a.node_id, a.source_id, a.label, a.position, a.loc_kind, a.loc_start, a.loc_end, a.loc_anchor, a.created_at, a.updated_at],
        )?;
    }
    // 快照裡沒有、也沒有被引用的來源刪掉
    for s in attachments::sources_of_tab(&tx, tab_id)? {
        if !source_ids.contains(s.id.as_str()) {
            attachments::delete_orphan_source(&tx, &s.id)?;
        }
    }
    // 出處整批依快照重建；目標或來源已不存在的略過
    tx.execute(
        "DELETE FROM citations WHERE target_id IN (SELECT id FROM nodes WHERE tab_id = ?1)
            OR target_id IN (SELECT id FROM relations WHERE tab_id = ?1)
            OR source_id IN (SELECT id FROM sources WHERE tab_id = ?1)",
        [tab_id],
    )?;
    let valid: Vec<Citation> = content
        .citations
        .iter()
        .filter(|c| source_ids.contains(c.source_id.as_str()) && (node_ids.contains(c.target_id.as_str()) || rel_ids.contains(c.target_id.as_str())))
        .cloned()
        .collect();
    transfer::insert_citations(tx, &valid)?;
    tx.execute("DELETE FROM tab_zones WHERE tab_id = ?1", [tab_id])?;
    for z in &content.zones {
        tx.execute("INSERT INTO tab_zones (tab_id, bx, by, color) VALUES (?1, ?2, ?3, ?4)", params![tab_id, z.bx, z.by, z.color])?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::nodes::{self, NewNode, NodePatch};
    use crate::store::{open_in_memory, relations};

    fn snapshot(c: &Connection, tab: &str) -> TabContent {
        TabContent {
            nodes: nodes::list(c, tab).unwrap(),
            relations: relations::list(c, tab).unwrap(),
            zones: tabs::get(c, tab).unwrap().zones,
            sources: attachments::sources_of_tab(c, tab).unwrap(),
            attachments: attachments::attachments_of_tab(c, tab).unwrap(),
            citations: transfer::citations_of_tab(c, tab).unwrap(),
        }
    }

    #[test]
    fn restores_deleted_node_edits_and_relations() {
        let c = open_in_memory().unwrap();
        let t = tabs::ensure_default(&c).unwrap();
        let a = nodes::create(&c, &NewNode::at(&t, 0.0, 0.0)).unwrap();
        let b = nodes::create(&c, &NewNode::at(&t, 1.0, 0.0)).unwrap();
        relations::create(&c, &a.id, &b.id, "related").unwrap();
        tabs::set_zone(&c, &t, 0, 0, Some("#00e5ff")).unwrap();
        let doc = attachments::NewAttachment {
            node_id: b.id.clone(), label: "報告".into(), kind: "file".into(), uri: r"C:\a.pdf".into(), title: "a.pdf".into(),
            loc_kind: "page".into(), loc_start: Some(3.0), loc_end: None, loc_anchor: None,
        };
        attachments::add(&c, &doc).unwrap();
        let before = snapshot(&c, &t);
        assert_eq!(before.attachments.len(), 1);

        nodes::update(&c, &a.id, &NodePatch { title: Some("改過".into()), ..Default::default() }).unwrap();
        nodes::delete(&c, &b.id).unwrap();
        let extra = nodes::create(&c, &NewNode::at(&t, 5.0, 5.0)).unwrap();
        tabs::set_zone(&c, &t, 0, 0, None).unwrap();

        replace(&c, &t, &before).unwrap();
        assert_eq!(snapshot(&c, &t), before);
        assert!(nodes::get(&c, &extra.id).is_err());
    }

    #[test]
    fn rejects_foreign_or_dangling_data() {
        let c = open_in_memory().unwrap();
        let t = tabs::ensure_default(&c).unwrap();
        let t2 = tabs::create(&c, "B").unwrap().id;
        let a = nodes::create(&c, &NewNode::at(&t, 0.0, 0.0)).unwrap();
        let b = nodes::create(&c, &NewNode::at(&t, 1.0, 0.0)).unwrap();
        let r = relations::create(&c, &a.id, &b.id, "related").unwrap();
        assert!(replace(&c, &t2, &snapshot(&c, &t)).is_err());
        let dangling = TabContent { nodes: vec![a], relations: vec![r], zones: vec![], sources: vec![], attachments: vec![], citations: vec![] };
        assert!(replace(&c, &t, &dangling).is_err());
        assert_eq!(nodes::list(&c, &t).unwrap().len(), 2); // 被拒絕時不動資料
    }
}

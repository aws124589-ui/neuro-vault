//! 複製分頁（「複製成新分頁」，例如讓 AI 自動操作前先備份一份）。
//!
//! - 複製知識內容：節點、關係、來源、附件、出處、區塊顏色，以及重心、視角、檔案保存方式
//! - 每筆資料換新的 id，彼此的參照跟著換；節點編號（N-01…）照舊
//! - 不複製對話紀錄：對話屬於原本的分頁
//! - 複製進知識庫的檔案（files/）兩個分頁共用同一份：檔案只增不刪，指向同一個檔名沒有問題
//! - 新分頁放在原分頁的右邊
//!
//! 加密的分頁不在這裡處理（呼叫端拒絕）：複製出來的內容會是明文。

use std::collections::HashMap;

use rusqlite::{params, Connection};

use super::content::{self, TabContent};
use super::error::Result;
use super::tabs::{self, Tab};
use super::{attachments, new_id, nodes, relations, transfer};

pub fn duplicate(c: &Connection, tab_id: &str, name: &str) -> Result<Tab> {
    let src = tabs::get(c, tab_id)?;
    let old_nodes = nodes::list(c, tab_id)?;
    let old_rels = relations::list(c, tab_id)?;
    let old_sources = attachments::sources_of_tab(c, tab_id)?;
    let old_atts = attachments::attachments_of_tab(c, tab_id)?;
    let old_cites = transfer::citations_of_tab(c, tab_id)?;

    let tx = c.unchecked_transaction()?;
    let tab = tabs::create(&tx, name)?;
    let cam = src.camera;
    tx.execute(
        "UPDATE tabs SET file_storage = ?2, anchor_x = ?3, anchor_y = ?4, camera_x = ?5, camera_y = ?6, camera_z = ?7 WHERE id = ?1",
        params![tab.id, src.file_storage, src.anchor.x, src.anchor.y, cam.map(|c| c.x), cam.map(|c| c.y), cam.map(|c| c.z)],
    )?;

    let remap = |list: Vec<String>| -> HashMap<String, String> { list.into_iter().map(|id| (id, new_id())).collect() };
    let node_ids = remap(old_nodes.iter().map(|n| n.id.clone()).collect());
    let rel_ids = remap(old_rels.iter().map(|r| r.id.clone()).collect());
    let source_ids = remap(old_sources.iter().map(|s| s.id.clone()).collect());

    let copy = TabContent {
        nodes: old_nodes.into_iter().map(|mut n| {
            n.id = node_ids[&n.id].clone();
            n.tab_id = tab.id.clone();
            n
        }).collect(),
        relations: old_rels.into_iter().map(|mut r| {
            r.id = rel_ids[&r.id].clone();
            r.tab_id = tab.id.clone();
            r.from_id = node_ids[&r.from_id].clone();
            r.to_id = node_ids[&r.to_id].clone();
            r
        }).collect(),
        zones: src.zones.clone(),
        sources: old_sources.into_iter().map(|mut s| {
            s.id = source_ids[&s.id].clone();
            s.tab_id = tab.id.clone();
            s
        }).collect(),
        attachments: old_atts.into_iter().filter_map(|mut a| {
            a.id = new_id();
            a.node_id = node_ids.get(&a.node_id)?.clone();
            a.source_id = source_ids.get(&a.source_id)?.clone();
            Some(a)
        }).collect(),
        citations: old_cites.into_iter().filter_map(|mut ct| {
            ct.id = new_id();
            ct.target_id = node_ids.get(&ct.target_id).or_else(|| rel_ids.get(&ct.target_id))?.clone();
            ct.source_id = source_ids.get(&ct.source_id)?.clone();
            Some(ct)
        }).collect(),
    };
    content::replace_in(&tx, &tab.id, &copy)?;
    tx.commit()?;
    tabs::move_to(c, &tab.id, (src.position + 1) as usize)?;
    tabs::get(c, &tab.id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::nodes::NewNode;
    use crate::store::open_in_memory;
    use crate::store::transfer::Citation;

    #[test]
    fn copies_everything_with_new_ids_and_keeps_the_original() {
        let c = open_in_memory().unwrap();
        let t = tabs::ensure_default(&c).unwrap();
        let other = tabs::create(&c, "後面的分頁").unwrap();
        let a = nodes::create(&c, &NewNode::at(&t, 0.0, 0.0)).unwrap();
        let b = nodes::create(&c, &NewNode::at(&t, 10.0, 0.0)).unwrap();
        let rel = relations::create(&c, &a.id, &b.id, "related").unwrap();
        tabs::set_zone(&c, &t, 1, 2, Some("#00e5ff")).unwrap();
        tabs::set_camera(&c, &t, tabs::Camera { x: 5.0, y: 6.0, z: 1.5 }).unwrap();
        let doc = attachments::NewAttachment {
            node_id: b.id.clone(), label: "報告".into(), kind: "file".into(), uri: r"C:\a.pdf".into(), title: "a.pdf".into(),
            loc_kind: "page".into(), loc_start: Some(3.0), loc_end: None, loc_anchor: None,
        };
        let (_, src) = attachments::add(&c, &doc).unwrap();
        let cite = |id: &str, target_kind: &str, target_id: &str| Citation {
            id: id.into(), target_kind: target_kind.into(), target_id: target_id.into(), source_id: src.id.clone(),
            loc_kind: "page".into(), loc_start: Some(3.0), loc_end: None, loc_anchor: None, quote: "摘錄".into(),
            created_by: "ai".into(), ai_model: None, confidence: None, created_at: 0, updated_at: 0,
        };
        transfer::insert_citations(&c, &[cite("c1", "node", &a.id), cite("c2", "relation", &rel.id)]).unwrap();

        let copy = duplicate(&c, &t, "備份").unwrap();

        // 放在原分頁右邊
        let order: Vec<String> = tabs::list(&c).unwrap().into_iter().map(|x| x.id).collect();
        assert_eq!(order, vec![t.clone(), copy.id.clone(), other.id.clone()]);
        assert_eq!(copy.zones, tabs::get(&c, &t).unwrap().zones);
        assert_eq!(copy.camera, Some(tabs::Camera { x: 5.0, y: 6.0, z: 1.5 }));

        let ns = nodes::list(&c, &copy.id).unwrap();
        assert_eq!(ns.len(), 2);
        assert!(ns.iter().all(|n| n.id != a.id && n.id != b.id));
        // 編號照舊
        let mut seqs: Vec<i64> = ns.iter().map(|n| n.seq).collect();
        seqs.sort();
        assert_eq!(seqs, vec![a.seq, b.seq]);
        let ids: Vec<&str> = ns.iter().map(|n| n.id.as_str()).collect();
        let rs = relations::list(&c, &copy.id).unwrap();
        assert_eq!(rs.len(), 1);
        assert!(ids.contains(&rs[0].from_id.as_str()) && ids.contains(&rs[0].to_id.as_str()));
        let srcs = attachments::sources_of_tab(&c, &copy.id).unwrap();
        assert_eq!(srcs.len(), 1);
        assert_ne!(srcs[0].id, src.id);
        let atts = attachments::attachments_of_tab(&c, &copy.id).unwrap();
        assert_eq!(atts.len(), 1);
        assert!(ids.contains(&atts[0].node_id.as_str()) && atts[0].source_id == srcs[0].id);
        let cs = transfer::citations_of_tab(&c, &copy.id).unwrap();
        assert_eq!(cs.len(), 2);
        assert!(cs.iter().all(|x| x.source_id == srcs[0].id && x.id != "c1" && x.id != "c2"));
        assert!(cs.iter().any(|x| x.target_kind == "relation" && x.target_id == rs[0].id));

        // 原分頁不受影響
        assert_eq!(nodes::list(&c, &t).unwrap().len(), 2);
        assert_eq!(transfer::citations_of_tab(&c, &t).unwrap().len(), 2);
        // 刪掉副本，原分頁還在
        tabs::delete(&c, &copy.id).unwrap();
        assert_eq!(relations::list(&c, &t).unwrap().len(), 1);
        assert_eq!(attachments::attachments_of_tab(&c, &t).unwrap().len(), 1);
    }
}

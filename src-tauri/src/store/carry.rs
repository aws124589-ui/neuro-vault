//! 背包：把節點放到目標分頁（docs/data-format.md §2.2「搬到其他分頁」）。
//!
//! - 背包只在前端的記憶體裡，記的是節點 id；放下時才從資料庫讀出最新的內容
//! - 複製（keep）：在目標分頁建立新的一筆，原節點不動；移動：建立新的一筆並刪除原節點，全部在同一個交易裡
//! - 一起放下的節點之間的關係跟著建立；連到沒有一起搬的節點的關係不帶（移動時原本的那條跟著原節點刪除）
//! - 附件、出處跟著建立；來源在目標分頁建立新的一筆，同一份外部檔案或網址已經在目標分頁就共用
//! - 位置：每個原分頁的節點保持原本的相對位置，整塊左右並排、以 center 為中心；位移是格子的整數倍，固定的節點仍在格子中心
//! - 同一個分頁裡的「移動」只改位置（id 不變）
//! - 受保護的分頁不能搬入（呼叫端與這裡都檢查）；受保護分頁的節點不在主資料庫裡，讀不到就算找不到

use std::collections::{HashMap, HashSet};

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use super::attachments::{self, Attachment, Source};
use super::content::{self, TabContent};
use super::error::{invalid, Result};
use super::nodes::{self, Node, OWN_SEQ};
use super::relations::{self, Relation};
use super::tabs;
use super::transfer::{self, Citation};
use super::{new_id, now_ms};

const GRID: f64 = 44.0;
/// 不同原分頁的節點並排時，中間空幾格
const GAP: f64 = GRID * 3.0;

#[derive(Debug, Clone, Deserialize)]
pub struct CarryItem {
    pub node_id: String,
    /// true：複製（原節點保留）；false：移動
    pub keep: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct CarryReport {
    /// 放進目標分頁的節點：[原本的 id, 新的 id]（同一個分頁裡移動的節點 id 不變）
    pub placed: Vec<(String, String)>,
    /// 找不到的節點（已被刪除，或分頁受保護）
    pub missing: Vec<String>,
    /// 移動時斷開的連結數（連到留在原分頁的節點）
    pub cut_links: usize,
    /// 有節點被移走的原分頁（前端要替它們記復原點）
    pub from_tabs: Vec<String>,
}

/// 一個分頁的內容（和前端的復原快照相同）
fn snapshot(c: &Connection, tab: &str) -> Result<TabContent> {
    Ok(TabContent {
        nodes: nodes::list(c, tab)?,
        relations: relations::list(c, tab)?,
        zones: tabs::get(c, tab)?.zones,
        sources: attachments::sources_of_tab(c, tab)?,
        attachments: attachments::attachments_of_tab(c, tab)?,
        citations: transfer::citations_of_tab(c, tab)?,
    })
}

/// 位移取格子的整數倍（固定的節點仍在格子中心）
fn snap(v: f64) -> f64 {
    (v / GRID).round() * GRID
}

pub fn drop_into(c: &Connection, items: &[CarryItem], to: &str, center: (f64, f64)) -> Result<CarryReport> {
    if tabs::get(c, to)?.locked {
        return invalid(tr!("受保護的分頁不能放入背包的節點", "Nodes from the backpack can't be put into a protected tab"));
    }
    let tx = c.unchecked_transaction()?;
    let mut rep = CarryReport::default();

    // ---- 讀出節點（同一個節點只算一次） ----
    let mut seen = HashSet::new();
    let mut picked: Vec<(Node, bool)> = Vec::new();
    for it in items {
        if !seen.insert(it.node_id.as_str()) {
            continue;
        }
        match nodes::get(&tx, &it.node_id) {
            Ok(n) if !tabs::get(&tx, &n.tab_id)?.locked => picked.push((n, it.keep)),
            _ => rep.missing.push(it.node_id.clone()),
        }
    }
    if picked.is_empty() {
        return Ok(rep);
    }

    // ---- 位置：依原分頁分組，各組保持相對位置，左右並排、整體以 center 為中心 ----
    let mut groups: Vec<String> = Vec::new();
    for (n, _) in &picked {
        if !groups.contains(&n.tab_id) {
            groups.push(n.tab_id.clone());
        }
    }
    let bbox = |tab: &str| {
        let ns = picked.iter().filter(|(n, _)| n.tab_id == tab);
        ns.fold((f64::MAX, f64::MIN, f64::MAX, f64::MIN), |(x0, x1, y0, y1), (n, _)| (x0.min(n.x), x1.max(n.x), y0.min(n.y), y1.max(n.y)))
    };
    let boxes: Vec<(f64, f64, f64, f64)> = groups.iter().map(|g| bbox(g)).collect();
    let total = boxes.iter().map(|b| b.1 - b.0).sum::<f64>() + GAP * (boxes.len() as f64 - 1.0);
    let mut left = center.0 - total / 2.0;
    let mut shift: HashMap<&str, (f64, f64)> = HashMap::new();
    for (g, b) in groups.iter().zip(&boxes) {
        shift.insert(g.as_str(), (snap(left - b.0), snap(center.1 - (b.2 + b.3) / 2.0)));
        left += b.1 - b.0 + GAP;
    }

    let mut cur = snapshot(&tx, to)?;
    let now = now_ms();

    // ---- 同一個分頁裡移動：只改位置 ----
    for (n, keep) in &picked {
        if n.tab_id == to && !keep {
            let (dx, dy) = shift[n.tab_id.as_str()];
            if let Some(m) = cur.nodes.iter_mut().find(|m| m.id == n.id) {
                m.x = n.x + dx;
                m.y = n.y + dy;
            }
            rep.placed.push((n.id.clone(), n.id.clone()));
        }
    }

    // ---- 其餘的複製一份到目標分頁 ----
    let mut copies: Vec<&(Node, bool)> = picked.iter().filter(|(n, keep)| n.tab_id != to || *keep).collect();
    copies.sort_by(|a, b| a.0.created_at.cmp(&b.0.created_at).then(a.0.seq.cmp(&b.0.seq)));
    let mut next: HashMap<&str, i64> = HashMap::new();
    for m in &cur.nodes {
        let g = OWN_SEQ.iter().find(|k| **k == m.kind).copied().unwrap_or("note");
        let s = next.entry(g).or_insert(0);
        *s = (*s).max(m.seq);
    }
    let mut node_map: HashMap<String, String> = HashMap::new();
    for (n, _) in &copies {
        let id = new_id();
        let g = OWN_SEQ.iter().find(|k| **k == n.kind).copied().unwrap_or("note");
        let s = next.entry(g).or_insert(0);
        *s += 1;
        let (dx, dy) = shift[n.tab_id.as_str()];
        cur.nodes.push(Node { id: id.clone(), tab_id: to.into(), seq: *s, x: n.x + dx, y: n.y + dy, updated_at: now, ..n.clone() });
        node_map.insert(n.id.clone(), id.clone());
        rep.placed.push((n.id.clone(), id));
    }
    let moving: HashSet<&str> = copies.iter().filter(|(_, keep)| !keep).map(|(n, _)| n.id.as_str()).collect();

    // 原分頁的關係、來源、附件、出處（每個分頁讀一次）
    let src_tabs: Vec<String> = {
        let mut v: Vec<String> = Vec::new();
        for (n, _) in &copies {
            if !v.contains(&n.tab_id) {
                v.push(n.tab_id.clone());
            }
        }
        v
    };
    let mut src_map: HashMap<String, String> = HashMap::new();
    let mut rel_map: HashMap<String, String> = HashMap::new();
    for t in &src_tabs {
        let s = snapshot(&tx, t)?;
        for r in &s.relations {
            match (node_map.get(&r.from_id), node_map.get(&r.to_id)) {
                (Some(a), Some(b)) => {
                    let id = new_id();
                    rel_map.insert(r.id.clone(), id.clone());
                    cur.relations.push(Relation { id, tab_id: to.into(), from_id: a.clone(), to_id: b.clone(), ..r.clone() });
                }
                (Some(_), None) if moving.contains(r.from_id.as_str()) => rep.cut_links += 1,
                (None, Some(_)) if moving.contains(r.to_id.as_str()) => rep.cut_links += 1,
                _ => {}
            }
        }
        // 用到的來源：同一份外部檔案或網址已經在目標分頁就共用，否則建立新的一筆
        let used: HashSet<&str> = s
            .attachments
            .iter()
            .filter(|a| node_map.contains_key(&a.node_id))
            .map(|a| a.source_id.as_str())
            .chain(s.citations.iter().filter(|ct| node_map.contains_key(&ct.target_id) || rel_map.contains_key(&ct.target_id)).map(|ct| ct.source_id.as_str()))
            .collect();
        for src in s.sources.iter().filter(|x| used.contains(x.id.as_str())) {
            let same = src.uri.as_deref().filter(|u| !u.is_empty() && src.kind != "chat").and_then(|u| cur.sources.iter().find(|o| o.kind == src.kind && o.uri.as_deref() == Some(u)));
            let id = match same {
                Some(o) => o.id.clone(),
                None => {
                    let id = new_id();
                    cur.sources.push(Source { id: id.clone(), tab_id: to.into(), ..src.clone() });
                    id
                }
            };
            src_map.insert(src.id.clone(), id);
        }
        for a in s.attachments.iter().filter(|a| node_map.contains_key(&a.node_id)) {
            cur.attachments.push(Attachment { id: new_id(), node_id: node_map[&a.node_id].clone(), source_id: src_map[&a.source_id].clone(), ..a.clone() });
        }
        for ct in &s.citations {
            let target = node_map.get(&ct.target_id).or_else(|| rel_map.get(&ct.target_id));
            if let (Some(tg), Some(sid)) = (target, src_map.get(&ct.source_id)) {
                cur.citations.push(Citation { id: new_id(), target_id: tg.clone(), source_id: sid.clone(), ..ct.clone() });
            }
        }
    }
    content::replace_in(&tx, to, &cur)?;

    // ---- 移動：刪除原節點；個人知識庫的條目、書僮的對話改指向新的節點 ----
    for (n, keep) in &copies {
        if *keep {
            continue;
        }
        nodes::delete_in(&tx, &n.id)?;
        tx.execute("UPDATE kb_entries SET source_tab_id = ?1, source_node_id = ?2 WHERE source_node_id = ?3", params![to, node_map[&n.id], n.id])?;
        // 書僮的對話跟著節點走（複製時不帶）
        super::chats::move_node_chats(&tx, &n.id, &node_map[&n.id], to)?;
        if !rep.from_tabs.contains(&n.tab_id) {
            rep.from_tabs.push(n.tab_id.clone());
        }
    }
    tx.commit()?;
    Ok(rep)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::attachments::NewAttachment;
    use crate::store::nodes::NewNode;
    use crate::store::{kb, open_in_memory};

    fn node(c: &Connection, tab: &str, title: &str, x: f64, y: f64) -> String {
        nodes::create(c, &NewNode { title: title.into(), ..NewNode::at(tab, x, y) }).unwrap().id
    }

    fn att(c: &Connection, node_id: &str, uri: &str) {
        attachments::add(
            c,
            &NewAttachment { node_id: node_id.into(), label: String::new(), kind: "file".into(), uri: uri.into(), title: "f".into(), loc_kind: "page".into(), loc_start: Some(3.0), loc_end: None, loc_anchor: None },
        )
        .unwrap();
    }

    /// A：蛋糕—烤箱—麵粉（蛋糕掛 r.pdf）；B：已經有一個節點，也掛 r.pdf
    fn setup() -> (Connection, String, String, [String; 3]) {
        let c = open_in_memory().unwrap();
        let a = tabs::create(&c, "A").unwrap().id;
        let b = tabs::create(&c, "B").unwrap().id;
        let cake = node(&c, &a, "蛋糕", 0.0, 0.0);
        let oven = node(&c, &a, "烤箱", 100.0, 0.0);
        let flour = node(&c, &a, "麵粉", 200.0, 0.0);
        relations::create(&c, &cake, &oven, "related").unwrap();
        relations::create(&c, &oven, &flour, "related").unwrap();
        att(&c, &cake, r"C:\r.pdf");
        let b1 = node(&c, &b, "既有", 0.0, 0.0);
        att(&c, &b1, r"C:\r.pdf");
        (c, a, b, [cake, oven, flour])
    }

    #[test]
    fn copies_keep_originals_and_links_between_them() {
        let (c, a, b, [cake, oven, _]) = setup();
        let items = [CarryItem { node_id: cake.clone(), keep: true }, CarryItem { node_id: oven.clone(), keep: true }];
        let r = drop_into(&c, &items, &b, (440.0, 220.0)).unwrap();
        assert_eq!(r.placed.len(), 2);
        assert_eq!((r.cut_links, r.from_tabs.len()), (0, 0));
        assert_eq!(nodes::list(&c, &a).unwrap().len(), 3);
        let ns = nodes::list(&c, &b).unwrap();
        assert_eq!(ns.len(), 3);
        // 新的 id、依 B 重新編號、保持相對位置（相距 100），整體以 center 為中心（位移是格子的整數倍）
        let new_cake = ns.iter().find(|n| n.title == "蛋糕").unwrap();
        let new_oven = ns.iter().find(|n| n.title == "烤箱").unwrap();
        assert_ne!(new_cake.id, cake);
        assert_eq!((new_cake.seq, new_oven.seq), (2, 3));
        assert_eq!(new_oven.x - new_cake.x, 100.0);
        assert_eq!(new_cake.x % GRID, 0.0);
        // 兩個之間的連結帶過來，連到麵粉的沒有
        let rels = relations::list(&c, &b).unwrap();
        assert_eq!(rels.len(), 1);
        // 同一份 r.pdf 共用 B 原本的來源；附件跟著建立
        assert_eq!(attachments::sources_of_tab(&c, &b).unwrap().len(), 1);
        assert_eq!(attachments::attachments_of_tab(&c, &b).unwrap().len(), 2);
    }

    #[test]
    fn move_deletes_originals_cuts_outside_links_and_repoints_kb() {
        let (c, a, b, [cake, oven, flour]) = setup();
        kb::upsert_node(&c, &a, &oven, "N-02", "烤箱", "內文").unwrap();
        let tutor = crate::store::chats::for_node(&c, &a, &oven, "烤箱").unwrap();
        let items = [CarryItem { node_id: oven.clone(), keep: false }, CarryItem { node_id: "沒有這個".into(), keep: false }];
        let r = drop_into(&c, &items, &b, (0.0, 0.0)).unwrap();
        assert_eq!(r.missing, vec!["沒有這個".to_string()]);
        assert_eq!(r.cut_links, 2);
        assert_eq!(r.from_tabs, vec![a.clone()]);
        let left: Vec<String> = nodes::list(&c, &a).unwrap().into_iter().map(|n| n.id).collect();
        assert_eq!(left, vec![cake, flour]);
        assert!(relations::list(&c, &a).unwrap().is_empty());
        let new_id = &r.placed[0].1;
        let n: (String, String) = c.query_row("SELECT source_tab_id, source_node_id FROM kb_entries", [], |x| Ok((x.get(0)?, x.get(1)?))).unwrap();
        assert_eq!(n, (b.clone(), new_id.clone()));
        assert_eq!(nodes::get(&c, new_id).unwrap().tab_id, b);
        // 書僮的對話跟著過去
        let moved = crate::store::chats::of_node(&c, new_id).unwrap().unwrap();
        assert_eq!((moved.id, moved.tab_id), (tutor.id, b.clone()));
    }

    #[test]
    fn same_tab_move_only_changes_position() {
        let (c, a, _, [cake, ..]) = setup();
        let r = drop_into(&c, &[CarryItem { node_id: cake.clone(), keep: false }], &a, (440.0, 440.0)).unwrap();
        assert_eq!(r.placed, vec![(cake.clone(), cake.clone())]);
        let n = nodes::get(&c, &cake).unwrap();
        assert_eq!((n.x, n.y), (440.0, 440.0));
        assert_eq!(nodes::list(&c, &a).unwrap().len(), 3);
        assert_eq!(relations::list(&c, &a).unwrap().len(), 2);
    }

    #[test]
    fn refuses_protected_target() {
        let (c, a, b, [cake, ..]) = setup();
        c.execute("UPDATE tabs SET locked = 1 WHERE id = ?1", [&b]).unwrap();
        assert!(drop_into(&c, &[CarryItem { node_id: cake, keep: true }], &b, (0.0, 0.0)).is_err());
        assert_eq!(nodes::list(&c, &a).unwrap().len(), 3);
    }
}

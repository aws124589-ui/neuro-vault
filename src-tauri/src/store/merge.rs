//! 合併分頁（分頁管理勾選兩個以上的分頁後「合併分頁」）：把它們的內容複製成一個新分頁，原本的分頁保留。
//!
//! - 節點、關係、來源、附件、出處、對話都帶過去，每一筆換新的 id（借用匯出／匯入的 export_tabs、renew_ids、apply）
//! - 位置：各分頁整塊左右並排，位移是區塊（5×5 格）的整數倍，固定在格子上的節點與區塊顏色都還對得齊；
//!   要不要帶區塊顏色由呼叫端決定（之後要重新排列時就不帶）
//! - 節點編號依原本分頁的順序重新編（N、C、D、T 各自從 1 開始）
//! - 同樣的節點：同類型、標題相同（不分大小寫、忽略多餘空白）。文件、對話節點不比對（同名不代表同一份檔案或同一段對話）。
//!   dedupe 時併成一個：保留最早的一個，其他的內文不同時接在後面，連結、附件、出處都轉過去
//! - 同一份外部檔案或網址（kind + uri 相同）的來源合成一筆
//! - 受保護的分頁不能合併（內容是密文；呼叫端拒絕）

use std::collections::{HashMap, HashSet};

use rusqlite::Connection;
use serde::Serialize;

use super::error::{invalid, Result};
use super::nodes::{OWN_SEQ, SEALED};
use super::tabs::{self, Tab, Zone};
use super::transfer::{self, ExportFile, Mode};
use super::{new_id, now_ms};

/// 一個區塊的寬度（world px）：5 格 × 44
const ZONE: f64 = 220.0;
/// 分頁與分頁之間空幾個區塊
const GAP_BLOCKS: f64 = 2.0;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct MergeReport {
    pub tab: Tab,
    /// 比對了幾個節點
    pub compared: usize,
    /// 和別的節點重複的節點數（不含保留下來的那一個）
    pub duplicates: usize,
    /// 實際併掉的節點數（沒勾「移除同樣節點」時是 0）
    pub removed: usize,
    /// 匯入時略過的資料（正常情況是空的）
    pub skipped: Vec<String>,
}

fn norm_title(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

/// ids：要合併的分頁（照分頁列的順序處理）；zones：要不要帶區塊顏色
pub fn merge(c: &Connection, ids: &[String], name: &str, dedupe: bool, zones: bool) -> Result<MergeReport> {
    let all = tabs::list(c)?;
    let order: Vec<&Tab> = all.iter().filter(|t| ids.contains(&t.id)).collect();
    if order.len() < 2 {
        return invalid(tr!("至少要選兩個分頁才能合併", "Pick at least two tabs to merge"));
    }
    if let Some(t) = order.iter().find(|t| t.locked) {
        return invalid(trf!("「{}」受保護，請先解除加密再合併", "“{}” is protected. Remove its encryption before merging.", t.name));
    }
    let name: String = name.trim().chars().take(tabs::NAME_MAX).collect();
    if name.is_empty() {
        return invalid(tr!("請輸入分頁名稱", "Enter a tab name"));
    }
    let pos_of: HashMap<&str, usize> = order.iter().enumerate().map(|(i, t)| (t.id.as_str(), i)).collect();
    let set: HashSet<String> = order.iter().map(|t| t.id.clone()).collect();
    let src = transfer::export_tabs(c, &set, env!("CARGO_PKG_VERSION"))?;
    let mut f = transfer::renew_ids(&src, false);
    // renew 之後的分頁 id → 原本的順序
    let renewed_pos: HashMap<String, usize> = src.tabs.iter().zip(f.tabs.iter()).map(|(a, b)| (b.id.clone(), pos_of[a.id.as_str()])).collect();
    let tab_pos = |id: &str| renewed_pos.get(id).copied().unwrap_or(usize::MAX);

    // ---- 位置：各分頁整塊左右並排（位移是區塊的整數倍） ----
    let mut shift: HashMap<String, (f64, f64)> = HashMap::new();
    let mut cursor = 0.0_f64;
    let mut tabs_sorted: Vec<&Tab> = f.tabs.iter().collect();
    tabs_sorted.sort_by_key(|t| tab_pos(&t.id));
    for t in &tabs_sorted {
        let pts: Vec<(f64, f64)> = f.nodes.iter().filter(|n| n.tab_id == t.id).map(|n| (n.x, n.y)).collect();
        let (x0, x1, y0) = if pts.is_empty() {
            (0.0, 0.0, 0.0)
        } else {
            let x0 = pts.iter().map(|p| p.0).fold(f64::MAX, f64::min);
            let x1 = pts.iter().map(|p| p.0).fold(f64::MIN, f64::max);
            let y0 = pts.iter().map(|p| p.1).fold(f64::MAX, f64::min);
            (x0, x1, y0)
        };
        // 這塊的左上角對齊到 cursor（以區塊為單位），上緣對齊 0
        let bx0 = (x0 / ZONE).floor();
        let by0 = (y0 / ZONE).floor();
        let dx = cursor - bx0 * ZONE;
        let dy = -by0 * ZONE;
        shift.insert(t.id.clone(), (dx, dy));
        let width_blocks = ((x1 / ZONE).floor() - bx0 + 1.0).max(1.0);
        cursor += (width_blocks + GAP_BLOCKS) * ZONE;
    }
    for n in &mut f.nodes {
        if let Some((dx, dy)) = shift.get(&n.tab_id) {
            n.x += dx;
            n.y += dy;
        }
    }
    let mut new_zones: Vec<Zone> = Vec::new();
    if zones {
        for t in &tabs_sorted {
            let (dx, dy) = shift[&t.id];
            for z in &t.zones {
                let (bx, by) = (z.bx + (dx / ZONE).round() as i64, z.by + (dy / ZONE).round() as i64);
                new_zones.retain(|o| (o.bx, o.by) != (bx, by));
                new_zones.push(Zone { bx, by, color: z.color.clone() });
            }
        }
    }

    // ---- 同樣的節點 ----
    // 依分頁順序、建立時間排好，保留最早的
    f.nodes.sort_by(|a, b| tab_pos(&a.tab_id).cmp(&tab_pos(&b.tab_id)).then(a.created_at.cmp(&b.created_at)).then(a.seq.cmp(&b.seq)));
    let compared = f.nodes.len();
    let mut keep_of: HashMap<(String, String), usize> = HashMap::new();
    let mut gone: HashMap<String, String> = HashMap::new(); // 併掉的 → 保留的
    let mut duplicates = 0;
    for i in 0..f.nodes.len() {
        let n = &f.nodes[i];
        let key = (n.kind.clone(), norm_title(&n.title));
        if key.1.is_empty() || SEALED.contains(&n.kind.as_str()) {
            continue;
        }
        match keep_of.get(&key) {
            None => {
                keep_of.insert(key, i);
            }
            Some(&k) => {
                duplicates += 1;
                if dedupe {
                    let (body, color) = (f.nodes[i].body.trim().to_string(), f.nodes[i].color.clone());
                    let gone_id = f.nodes[i].id.clone();
                    let kept = &mut f.nodes[k];
                    if !body.is_empty() && !kept.body.contains(&body) {
                        kept.body = if kept.body.trim().is_empty() { body } else { format!("{}\n\n{}", kept.body.trim_end(), body) };
                    }
                    if kept.color.is_none() {
                        kept.color = color;
                    }
                    gone.insert(gone_id, kept.id.clone());
                }
            }
        }
    }
    let removed = gone.len();
    if removed > 0 {
        f.nodes.retain(|n| !gone.contains_key(&n.id));
        let to = |id: &mut String| {
            if let Some(k) = gone.get(id.as_str()) {
                *id = k.clone();
            }
        };
        let directed: HashSet<String> = f.types.iter().filter(|t| t.applies_to == "relation" && t.directed).map(|t| t.key.clone()).collect();
        let mut seen = HashSet::new();
        let mut rel_gone: HashMap<String, String> = HashMap::new();
        let mut kept_by_key: HashMap<(String, String, String), String> = HashMap::new();
        for r in &mut f.relations {
            to(&mut r.from_id);
            to(&mut r.to_id);
        }
        f.relations.retain(|r| {
            if r.from_id == r.to_id {
                return false;
            }
            let (a, b) = if directed.contains(&r.kind) || r.from_id < r.to_id { (r.from_id.clone(), r.to_id.clone()) } else { (r.to_id.clone(), r.from_id.clone()) };
            let key = (a, b, r.kind.clone());
            if seen.insert(key.clone()) {
                kept_by_key.insert(key, r.id.clone());
                true
            } else {
                rel_gone.insert(r.id.clone(), kept_by_key[&key].clone());
                false
            }
        });
        for a in &mut f.attachments {
            to(&mut a.node_id);
        }
        for ct in &mut f.citations {
            to(&mut ct.target_id);
            if let Some(k) = rel_gone.get(&ct.target_id) {
                ct.target_id = k.clone();
            }
        }
    }

    // ---- 同一份外部檔案或網址的來源合成一筆 ----
    let mut src_keep: HashMap<(String, String), String> = HashMap::new();
    let mut src_gone: HashMap<String, String> = HashMap::new();
    for s in &f.sources {
        let Some(uri) = s.uri.as_ref().filter(|u| !u.is_empty() && s.kind != "chat") else { continue };
        let key = (s.kind.clone(), uri.clone());
        match src_keep.get(&key) {
            Some(k) => {
                src_gone.insert(s.id.clone(), k.clone());
            }
            None => {
                src_keep.insert(key, s.id.clone());
            }
        }
    }
    if !src_gone.is_empty() {
        f.sources.retain(|s| !src_gone.contains_key(&s.id));
        for a in &mut f.attachments {
            if let Some(k) = src_gone.get(&a.source_id) {
                a.source_id = k.clone();
            }
        }
        for ct in &mut f.citations {
            if let Some(k) = src_gone.get(&ct.source_id) {
                ct.source_id = k.clone();
            }
        }
    }
    // 同一個節點掛了兩次同一個來源、同一個位置：只留一個
    let mut att_seen = HashSet::new();
    f.attachments.retain(|a| att_seen.insert((a.node_id.clone(), a.source_id.clone(), a.loc_kind.clone(), a.loc_start.map(f64::to_bits), a.loc_end.map(f64::to_bits), a.loc_anchor.clone())));

    // ---- 節點編號：依分頁順序重新編，每種前綴各自從 1 開始 ----
    let mut next: HashMap<&str, i64> = HashMap::new();
    for n in &mut f.nodes {
        let group = OWN_SEQ.iter().find(|k| **k == n.kind).copied().unwrap_or("note");
        let s = next.entry(group).or_insert(0);
        *s += 1;
        n.seq = *s;
    }

    // ---- 全部歸到一個新分頁 ----
    let first = tabs_sorted[0];
    let tab_id = new_id();
    let now = now_ms();
    let merged_tab = Tab {
        id: tab_id.clone(),
        name,
        position: 0,
        locked: false,
        file_storage: first.file_storage.clone(),
        anchor: first.anchor,
        camera: None,
        zones: new_zones,
        created_at: now,
        updated_at: now,
    };
    let into = |id: &mut String| *id = tab_id.clone();
    for n in &mut f.nodes {
        into(&mut n.tab_id);
    }
    for r in &mut f.relations {
        into(&mut r.tab_id);
    }
    for s in &mut f.sources {
        into(&mut s.tab_id);
    }
    for h in &mut f.chats {
        into(&mut h.tab_id);
    }
    f.tabs = vec![merged_tab];
    f.active_tab = Some(tab_id);
    let file = ExportFile { tab_secrets: Vec::new(), crypto: None, ..f };

    let before: HashSet<String> = all.iter().map(|t| t.id.clone()).collect();
    let rep = transfer::apply(c, &file, Mode::Append)?;
    let tab = tabs::list(c)?.into_iter().find(|t| !before.contains(&t.id)).ok_or_else(|| super::Error::Invalid(tr!("合併失敗", "Merge failed").into()))?;
    Ok(MergeReport { tab, compared, duplicates, removed, skipped: rep.skipped })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::attachments::{self, NewAttachment};
    use crate::store::nodes::{self, NewNode};
    use crate::store::{chats, open_in_memory, relations};

    fn node(c: &Connection, tab: &str, title: &str, body: &str, x: f64) -> String {
        nodes::create(c, &NewNode { title: title.into(), body: body.into(), ..NewNode::at(tab, x, 0.0) }).unwrap().id
    }

    fn att(c: &Connection, node_id: &str, uri: &str) {
        attachments::add(
            c,
            &NewAttachment { node_id: node_id.into(), label: String::new(), kind: "file".into(), uri: uri.into(), title: "f".into(), loc_kind: "none".into(), loc_start: None, loc_end: None, loc_anchor: None },
        )
        .unwrap();
    }

    fn setup() -> (Connection, String, String) {
        let c = open_in_memory().unwrap();
        let a = tabs::create(&c, "A").unwrap().id;
        let b = tabs::create(&c, "B").unwrap().id;
        let a1 = node(&c, &a, "蛋糕", "麵粉", 0.0);
        let a2 = node(&c, &a, "烤箱", "", 200.0);
        relations::create(&c, &a1, &a2, "related").unwrap();
        att(&c, &a1, r"C:\r.pdf");
        let b1 = node(&c, &b, "  蛋糕 ", "打發蛋白", 0.0);
        let b2 = node(&c, &b, "奶油", "", 100.0);
        relations::create(&c, &b1, &b2, "related").unwrap();
        att(&c, &b1, r"C:\r.pdf");
        let ch = chats::create(&c, &b, "聊").unwrap();
        chats::append(&c, &ch.id, "user", "問", None, &[]).unwrap();
        (c, a, b)
    }

    #[test]
    fn merges_and_removes_same_nodes() {
        let (c, a, b) = setup();
        let r = merge(&c, &[a.clone(), b.clone()], "合併", true, false).unwrap();
        assert_eq!((r.compared, r.duplicates, r.removed), (4, 1, 1));
        assert!(r.skipped.is_empty(), "{:?}", r.skipped);
        let ns = nodes::list(&c, &r.tab.id).unwrap();
        assert_eq!(ns.len(), 3);
        let cake = ns.iter().find(|n| n.title == "蛋糕").unwrap();
        assert_eq!(cake.body, "麵粉\n\n打發蛋白");
        // 兩條連結都轉到保留的「蛋糕」
        let rels = relations::list(&c, &r.tab.id).unwrap();
        assert_eq!(rels.len(), 2);
        assert!(rels.iter().all(|x| x.from_id == cake.id || x.to_id == cake.id));
        // 同一份檔案只剩一個來源、蛋糕只掛一次
        assert_eq!(attachments::sources_of_tab(&c, &r.tab.id).unwrap().len(), 1);
        assert_eq!(attachments::attachments_of_tab(&c, &r.tab.id).unwrap().len(), 1);
        // 編號重新編、對話帶過來、原分頁保留
        let mut seqs: Vec<i64> = ns.iter().map(|n| n.seq).collect();
        seqs.sort();
        assert_eq!(seqs, vec![1, 2, 3]);
        assert_eq!(chats::of_tab(&c, &r.tab.id).unwrap().0.len(), 1);
        assert_eq!(nodes::list(&c, &a).unwrap().len(), 2);
        assert_eq!(tabs::list(&c).unwrap().len(), 3);
        assert_eq!(r.tab.name, "合併");
    }

    #[test]
    fn keeps_duplicates_when_not_asked_and_places_tabs_side_by_side() {
        let (c, a, b) = setup();
        let r = merge(&c, &[a, b], "合併", false, true).unwrap();
        assert_eq!((r.duplicates, r.removed), (1, 0));
        let ns = nodes::list(&c, &r.tab.id).unwrap();
        assert_eq!(ns.len(), 4);
        // B 的節點整塊移到 A 的右邊（A 佔 1 個區塊，再空 2 個）
        let b_cake = ns.iter().find(|n| n.title.trim() == "蛋糕" && n.body == "打發蛋白").unwrap();
        assert_eq!(b_cake.x, 3.0 * ZONE);
    }

    #[test]
    fn rejects_bad_requests() {
        let (c, a, _) = setup();
        assert!(merge(&c, &[a.clone()], "x", true, false).is_err());
        let b = tabs::list(&c).unwrap()[1].id.clone();
        assert!(merge(&c, &[a, b], "  ", true, false).is_err());
    }
}

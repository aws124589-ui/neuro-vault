//! 資料庫升級測試：舊版程式存下的知識庫，升級到目前的結構後資料一筆不少、內容不變。
//!
//! - `test-fixtures/upgrade/vault-vN.db`：第 N 版結構的樣本知識庫（測試資料，不是使用者的資料），
//!   旁邊的 `vault-vN.json` 是當時完整匯出的內容。每次改資料結構（schema.rs 的 CURRENT 加一）之前，
//!   先用目前的程式跑 `cargo test make_upgrade_fixture -- --ignored` 留下這一版的樣本，再改結構。
//! - 測試把每一份樣本複製出來、用 `store::open` 打開（會先備份再升級），
//!   確認當時匯出的每個欄位升級後都還在、值都一樣，受保護的分頁用樣本密碼還解得開。

use std::path::{Path, PathBuf};

use rusqlite::Connection;
use serde_json::Value;

use super::attachments::{self, NewAttachment};
use super::nodes::{self, NewNode};
use super::transfer::{self, Citation};
use super::{chats, kb, open, open_in_memory, relations, schema, tabs};
use crate::lock::{self, Session, LEVEL_BASIC};

/// 樣本裡受保護分頁的密碼（只用在測試資料）
const FIXTURE_PW: &str = "2468";

fn fixture_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("test-fixtures").join("upgrade")
}

fn temp_dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("nv-upgrade-{name}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn version(c: &Connection) -> i32 {
    c.pragma_query_value(None, "user_version", |r| r.get(0)).unwrap()
}

fn backups(dir: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir.join("backups")).map(|r| r.map(|e| e.unwrap().path()).collect()).unwrap_or_default()
}

/// 完整匯出（和程式的「匯出」一樣帶上金鑰資訊與受保護分頁的密文）
fn export(c: &Connection) -> transfer::ExportFile {
    let mut f = transfer::export_all(c, "test").unwrap();
    f.crypto = lock::crypto_json(c).unwrap();
    f.tab_secrets = transfer::secrets(c).unwrap();
    f
}

/// 匯出的內容（去掉每次都不一樣的匯出時間與程式版本）
fn snapshot(c: &Connection) -> Value {
    let mut v = serde_json::to_value(export(c)).unwrap();
    let o = v.as_object_mut().unwrap();
    o.remove("exported_at");
    o.remove("app_version");
    v
}

/// old 的每個欄位在 new 裡都有、而且值相同（new 多出來的欄位是新版加的，不算）。
/// 陣列裡的物件有 id（類型表是 key）時依它配對，不看順序。類型表可以多出新版的內建類型。
fn assert_subset(old: &Value, new: &Value, path: &str) {
    match (old, new) {
        (Value::Object(a), Value::Object(b)) => {
            for (k, va) in a {
                // v12 起問題節點改用自己的 Q 編號，升級時重新編號
                if k == "seq" && a.get("type").and_then(Value::as_str) == Some("question") {
                    continue;
                }
                let vb = b.get(k).unwrap_or_else(|| panic!("升級後少了欄位 {path}.{k}"));
                assert_subset(va, vb, &format!("{path}.{k}"));
            }
        }
        (Value::Array(a), Value::Array(b)) => {
            if path.ends_with(".types") {
                assert!(b.len() >= a.len(), "{path} 的筆數變少了");
            } else {
                assert_eq!(a.len(), b.len(), "{path} 的筆數不同");
            }
            for (i, va) in a.iter().enumerate() {
                let key = if va.get("id").is_some() { "id" } else { "key" };
                let vb = match va.get(key) {
                    Some(id) => b.iter().find(|x| x.get(key) == Some(id)).unwrap_or_else(|| panic!("升級後少了 {path} 的 {id}")),
                    None => &b[i],
                };
                assert_subset(va, vb, &format!("{path}[{i}]"));
            }
        }
        _ => assert_eq!(old, new, "{path} 的值不同"),
    }
}

/// 樣本知識庫：每一種資料都放一些（分頁、各類型的節點、關係、區塊、視角、附件、出處、
/// 對話與附檔、個人知識庫條目、受保護的分頁）
fn build_sample(c: &Connection) {
    let t = tabs::ensure_default(c).unwrap();
    tabs::set_camera(c, &t, tabs::Camera { x: 120.0, y: -40.0, z: 1.25 }).unwrap();
    tabs::set_zone(c, &t, 0, 0, Some("#00e5ff")).unwrap();
    tabs::set_zone(c, &t, 1, -1, Some("#ff5c8a")).unwrap();
    let a = nodes::create(c, &NewNode { title: "蛋糕".into(), body: "低筋麵粉、雞蛋、砂糖\n第二行".into(), color: Some("#ffc14d".into()), ..NewNode::at(&t, 0.0, 0.0) }).unwrap();
    let b = nodes::create(
        c,
        &NewNode { title: "烤箱溫度".into(), body: "180 度".into(), ai_model: Some("qwen3:27b".into()), confidence: Some(0.82), ..NewNode::at(&t, 150.0, 20.0) },
    )
    .unwrap();
    let d = nodes::create(c, &NewNode { title: "食譜.pdf".into(), kind: "file".into(), ..NewNode::at(&t, -150.0, 0.0) }).unwrap();
    let code = nodes::create(c, &NewNode { title: "計時器".into(), body: "fn main() {}".into(), kind: "code".into(), ..NewNode::at(&t, 0.0, 150.0) }).unwrap();
    let doc = nodes::create(c, &NewNode { title: "食譜總覽".into(), kind: "document".into(), ..NewNode::at(&t, 0.0, -150.0) }).unwrap();
    relations::create(c, &a.id, &b.id, "related").unwrap();
    relations::create(c, &doc.id, &a.id, "next").unwrap();
    relations::create(c, &a.id, &code.id, "related").unwrap();
    nodes::update(c, &a.id, &nodes::NodePatch { pinned: Some(true), ..Default::default() }).unwrap();
    attachments::add(
        c,
        &NewAttachment {
            node_id: d.id.clone(),
            label: "食譜".into(),
            kind: "file".into(),
            uri: r"C:\測試\食譜.pdf".into(),
            title: "食譜.pdf".into(),
            loc_kind: "page".into(),
            loc_start: Some(3.0),
            loc_end: Some(5.0),
            loc_anchor: None,
        },
    )
    .unwrap();
    let src = transfer::export_all(c, "test").unwrap().sources[0].id.clone();
    transfer::insert_citations(
        c,
        &[Citation {
            id: super::new_id(),
            target_kind: "node".into(),
            target_id: b.id.clone(),
            source_id: src,
            loc_kind: "page".into(),
            loc_start: Some(7.0),
            loc_end: None,
            loc_anchor: None,
            quote: "預熱到 180 度".into(),
            created_by: "ai".into(),
            ai_model: Some("qwen3:27b".into()),
            confidence: Some(0.9),
            created_at: 1,
            updated_at: 1,
        }],
    )
    .unwrap();
    let ch = chats::create(c, &t, "烘焙討論").unwrap();
    chats::append(c, &ch.id, "user", "蛋糕要烤多久？", None, &[]).unwrap();
    chats::append(c, &ch.id, "assistant", "大約 30 分鐘。", Some("qwen3:27b"), &[]).unwrap();
    // v10：書僮的對話（屬於節點、訊息有引用）
    let tutor = chats::for_node(c, &t, &a.id, "蛋糕").unwrap();
    chats::append_quoted(c, &tutor.id, "user", "這是什麼意思？", None, &[], Some("低筋麵粉")).unwrap();
    kb::upsert_node(c, &t, &a.id, "N-01", "蛋糕", "低筋麵粉、雞蛋、砂糖").unwrap();
    // v11：問題解決（問題、原因、解法的狀態，有方向的關係）
    let q = nodes::create(c, &NewNode { title: "蛋糕塌陷".into(), kind: "question".into(), status: Some("doing".into()), ..NewNode::at(&t, 300.0, 0.0) }).unwrap();
    let cause = nodes::create(c, &NewNode { title: "太早開烤箱".into(), kind: "cause".into(), ..NewNode::at(&t, 300.0, 100.0) }).unwrap();
    let fix = nodes::create(c, &NewNode { title: "烤完再燜 5 分鐘".into(), kind: "solution".into(), status: Some("failed".into()), ..NewNode::at(&t, 400.0, 0.0) }).unwrap();
    relations::create(c, &cause.id, &q.id, "cause_of").unwrap();
    relations::create(c, &fix.id, &q.id, "solves").unwrap();
    relations::create(c, &q.id, &a.id, "sub_of").unwrap();

    // 第二個分頁：受保護（加密）
    let p = tabs::create(c, "機密分頁").unwrap();
    let s1 = nodes::create(c, &NewNode { title: "機密甲".into(), body: "不能外洩".into(), ..NewNode::at(&p.id, 0.0, 0.0) }).unwrap();
    let s2 = nodes::create(c, &NewNode { title: "機密乙".into(), ..NewNode::at(&p.id, 100.0, 0.0) }).unwrap();
    relations::create(c, &s1.id, &s2.id, "related").unwrap();
    let pc = chats::create(c, &p.id, "機密對話").unwrap();
    chats::append(c, &pc.id, "user", "這段也要加密", None, &[]).unwrap();
    let mut s = Session::default();
    lock::set_password(c, &mut s, LEVEL_BASIC, FIXTURE_PW).unwrap();
    lock::protect(c, &s, &p.id).unwrap();
}

/// v12：每個分頁的問題節點有自己的 Q 編號，從 1 依建立順序排下去
fn check_question_seq(c: &Connection, name: &str) {
    for t in tabs::list(c).unwrap().into_iter().filter(|t| !t.locked) {
        let mut qs: Vec<_> = nodes::list(c, &t.id).unwrap().into_iter().filter(|n| n.kind == "question").collect();
        qs.sort_by_key(|n| (n.created_at, n.seq));
        let seqs: Vec<i64> = qs.iter().map(|n| n.seq).collect();
        assert_eq!(seqs, (1..=qs.len() as i64).collect::<Vec<_>>(), "{name} 的問題編號");
    }
}

/// 樣本知識庫升級後：受保護的分頁用樣本密碼解得開，內容完整
fn check_protected_tab(c: &Connection) {
    let tab = tabs::list(c).unwrap().into_iter().find(|t| t.locked).expect("樣本裡應該有受保護的分頁");
    let mut s = Session::default();
    lock::unlock_key(c, &mut s, FIXTURE_PW).unwrap();
    let mem = open_in_memory().unwrap();
    lock::load_into(c, &mem, &s, &tab.id).unwrap();
    let mut titles: Vec<String> = nodes::list(&mem, &tab.id).unwrap().into_iter().map(|n| n.title).collect();
    titles.sort();
    assert_eq!(titles, ["機密乙", "機密甲"]);
    assert_eq!(chats::list(&mem, &tab.id).unwrap()[0].count, 1);
}

/// 留下目前結構版本的樣本。改資料結構之前先跑：
/// `cargo test make_upgrade_fixture -- --ignored`
#[test]
#[ignore]
fn make_upgrade_fixture() {
    let work = temp_dir("make");
    let c = open(&work.join("vault.db")).unwrap();
    build_sample(&c);
    let dir = fixture_dir();
    std::fs::create_dir_all(&dir).unwrap();
    let db = dir.join(format!("vault-v{}.db", schema::CURRENT));
    let _ = std::fs::remove_file(&db);
    // 寫成單一檔案（不留 WAL），再從那個檔案匯出當作對照
    c.execute("VACUUM INTO ?1", [db.to_string_lossy()]).unwrap();
    drop(c);
    let saved = Connection::open(&db).unwrap();
    let json = serde_json::to_string_pretty(&snapshot(&saved)).unwrap();
    std::fs::write(dir.join(format!("vault-v{}.json", schema::CURRENT)), json).unwrap();
    let _ = std::fs::remove_dir_all(&work);
}

#[test]
fn every_saved_fixture_upgrades_without_losing_data() {
    let mut found = 0;
    for entry in std::fs::read_dir(fixture_dir()).expect("找不到 test-fixtures/upgrade") {
        let path = entry.unwrap().path();
        if path.extension().and_then(|e| e.to_str()) != Some("db") {
            continue;
        }
        found += 1;
        let name = path.file_stem().unwrap().to_string_lossy().to_string();
        let old: Value = serde_json::from_str(&std::fs::read_to_string(path.with_extension("json")).unwrap()).unwrap();
        let work = temp_dir(&name);
        std::fs::copy(&path, work.join("vault.db")).unwrap();
        let c = open(&work.join("vault.db")).unwrap_or_else(|e| panic!("{name} 打不開：{e}"));
        assert_eq!(version(&c), schema::CURRENT, "{name}");
        assert_subset(&old, &snapshot(&c), &name);
        check_protected_tab(&c);
        check_question_seq(&c, &name);
        drop(c);
        let _ = std::fs::remove_dir_all(&work);
    }
    assert!(found > 0, "test-fixtures/upgrade 裡沒有樣本");
}

#[test]
fn sample_covers_every_kind_of_data() {
    // 確認樣本本身真的放了每一種資料（以免樣本少了某種資料，升級測試就測不到它）
    let c = open_in_memory().unwrap();
    build_sample(&c);
    let e = export(&c);
    let kinds: std::collections::BTreeSet<&str> = e.nodes.iter().map(|n| n.kind.as_str()).collect();
    assert_eq!(kinds.into_iter().collect::<Vec<_>>(), ["cause", "code", "document", "file", "note", "question", "solution"]);
    for k in ["next", "cause_of", "solves", "sub_of"] {
        assert!(e.relations.iter().any(|r| r.kind == k), "樣本少了關係 {k}");
    }
    assert!(e.nodes.iter().any(|n| n.status.is_some()));
    assert!(!e.attachments.is_empty() && !e.citations.is_empty() && !e.chat_messages.is_empty() && !e.kb_entries.is_empty());
    assert!(e.chats.iter().any(|h| h.node_id.is_some()) && e.chat_messages.iter().any(|m| m.quote.is_some()));
    assert_eq!(e.tab_secrets.len(), 1);
    assert!(e.crypto.is_some());
    check_protected_tab(&c);
}

#[test]
fn old_database_is_backed_up_before_upgrading() {
    let dir = temp_dir("backup");
    let path = dir.join("vault.db");
    {
        let c = Connection::open(&path).unwrap();
        c.execute_batch(include_str!("schema.sql")).unwrap();
        c.pragma_update(None, "user_version", 1).unwrap();
        c.execute("INSERT INTO tabs (id, name, position, created_at, updated_at) VALUES ('t', '舊分頁', 0, 0, 0)", []).unwrap();
    }
    let c = open(&path).unwrap();
    assert_eq!(version(&c), schema::CURRENT);
    let files = backups(&dir);
    assert_eq!(files.len(), 1);
    let name = files[0].file_name().unwrap().to_string_lossy().to_string();
    assert!(name.starts_with("vault-v1-before-upgrade-"), "{name}");
    // 備份是升級前的原樣
    let b = Connection::open(&files[0]).unwrap();
    assert_eq!(version(&b), 1);
    let tab: String = b.query_row("SELECT name FROM tabs", [], |r| r.get(0)).unwrap();
    assert_eq!(tab, "舊分頁");
    drop((b, c));
    // 已經是最新版本：再打開不會再備份
    drop(open(&path).unwrap());
    assert_eq!(backups(&dir).len(), 1);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn new_database_makes_no_backup() {
    let dir = temp_dir("fresh");
    drop(open(&dir.join("vault.db")).unwrap());
    assert!(backups(&dir).is_empty());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn v2_database_with_data_upgrades_intact() {
    // 從第 2 版（最早有對話紀錄的版本）開始：用 SQL 照當時的結構放資料，升級到最新
    let c = Connection::open_in_memory().unwrap();
    c.execute_batch(include_str!("schema.sql")).unwrap();
    c.execute_batch(include_str!("schema_v2.sql")).unwrap();
    c.pragma_update(None, "user_version", 2).unwrap();
    c.execute_batch(
        "INSERT INTO tabs (id, name, position, camera_x, camera_y, camera_z, created_at, updated_at) VALUES ('t', '舊筆記', 0, 10, 20, 1.5, 1, 2);
         INSERT INTO tab_zones (tab_id, bx, by, color) VALUES ('t', 2, 3, '#00e5ff');
         INSERT INTO nodes (id, tab_id, seq, type, title, body, color, x, y, pinned, created_by, ai_model, confidence, created_at, updated_at)
           VALUES ('a', 't', 1, 'note', '甲', '內文甲', '#ffc14d', 1, 2, 1, 'human', NULL, NULL, 1, 2),
                  ('b', 't', 2, 'note', '乙', '', NULL, 3, 4, 0, 'ai', 'qwen', 0.8, 1, 2),
                  ('d', 't', 3, 'document', '文件', '摘要', NULL, 5, 6, 1, 'ai', 'qwen', NULL, 1, 2);
         INSERT INTO relations (id, tab_id, from_id, to_id, type, note, created_by, created_at, updated_at)
           VALUES ('r', 't', 'a', 'b', 'related', '理由', 'human', 1, 2);
         INSERT INTO sources (id, tab_id, kind, uri, storage, title, created_at, updated_at)
           VALUES ('s', 't', 'file', 'C:\\書.pdf', 'external', '書.pdf', 1, 2);
         INSERT INTO attachments (id, node_id, source_id, label, position, loc_kind, loc_start, loc_end, created_at, updated_at)
           VALUES ('at', 'd', 's', '書', 0, 'page', 3, 5, 1, 2);
         INSERT INTO citations (id, target_kind, target_id, source_id, loc_kind, loc_start, quote, created_by, created_at, updated_at)
           VALUES ('c', 'node', 'a', 's', 'page', 7, '原文', 'ai', 1, 2);",
    )
    .unwrap();
    let ch: Vec<String> = c.prepare("PRAGMA table_info(chats)").unwrap().query_map([], |r| r.get(1)).unwrap().map(|r| r.unwrap()).collect();
    let cm: Vec<String> = c.prepare("PRAGMA table_info(chat_messages)").unwrap().query_map([], |r| r.get(1)).unwrap().map(|r| r.unwrap()).collect();
    // 依第 2 版實際的欄位放對話（不寫死欄位清單，免得和 schema_v2.sql 對不上）
    let fill = |cols: &[String], vals: &[(&str, &str)]| -> String {
        let pick: Vec<&(&str, &str)> = vals.iter().filter(|(k, _)| cols.iter().any(|c| c == k)).collect();
        format!("({}) VALUES ({})", pick.iter().map(|(k, _)| *k).collect::<Vec<_>>().join(", "), pick.iter().map(|(_, v)| *v).collect::<Vec<_>>().join(", "))
    };
    c.execute(&format!("INSERT INTO chats {}", fill(&ch, &[("id", "'ch'"), ("tab_id", "'t'"), ("title", "'討論'"), ("created_at", "1"), ("updated_at", "2")])), []).unwrap();
    c.execute(
        &format!(
            "INSERT INTO chat_messages {}",
            fill(&cm, &[("id", "'m'"), ("chat_id", "'ch'"), ("seq", "1"), ("role", "'user'"), ("content", "'問題'"), ("created_at", "1"), ("updated_at", "2")])
        ),
        [],
    )
    .unwrap();

    schema::migrate(&c).unwrap();
    assert_eq!(version(&c), schema::CURRENT);
    let e = transfer::export_all(&c, "test").unwrap();
    let tab = &e.tabs[0];
    assert_eq!((tab.name.as_str(), tab.camera.as_ref().map(|k| (k.x, k.y, k.z))), ("舊筆記", Some((10.0, 20.0, 1.5))));
    assert_eq!(tab.zones.len(), 1);
    let n = |id: &str| e.nodes.iter().find(|n| n.id == id).unwrap();
    assert_eq!((n("a").title.as_str(), n("a").body.as_str(), n("a").color.as_deref(), n("a").pinned), ("甲", "內文甲", Some("#ffc14d"), true));
    assert_eq!((n("b").created_by.as_str(), n("b").confidence), ("ai", Some(0.8)));
    assert_eq!((n("d").kind.as_str(), n("d").body.as_str()), ("document", "摘要"));
    assert_eq!((e.relations.len(), e.relations[0].note.as_str()), (1, "理由"));
    assert_eq!((e.attachments[0].loc_start, e.attachments[0].loc_end), (Some(3.0), Some(5.0)));
    assert_eq!((e.citations[0].loc_start, e.citations[0].quote.as_str()), (Some(7.0), "原文"));
    assert_eq!((e.chats.len(), e.chat_messages.len(), e.chat_messages[0].content.as_str()), (1, 1, "問題"));
    assert_eq!(e.chats[0].origin, "local");
}

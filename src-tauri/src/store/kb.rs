//! 個人知識庫（docs/data-format.md §2.9，技術：RAG 檢索增強）。
//! kb_entries 是使用者寫入的內容複本；kb_chunks 是快取：切好的段落與嵌入向量，可以隨時重建。

use std::collections::HashMap;

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use super::error::{invalid, Result};
use super::{new_id, now_ms};

/// 內文最多幾個字（和對話訊息相同）
pub const MAX_BODY: usize = 100_000;
/// 匯入的檔案最多幾個字（約一本 600 頁的書）
pub const MAX_FILE_BODY: usize = 1_000_000;
/// 一段最多幾個字：太長會稀釋向量，太短會失去上下文
pub const CHUNK_CHARS: usize = 600;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KbEntry {
    pub id: String,
    pub title: String,
    pub body: String,
    pub source_kind: String,
    #[serde(default)]
    pub source_tab_id: Option<String>,
    #[serde(default)]
    pub source_node_id: Option<String>,
    #[serde(default)]
    pub source_label: Option<String>,
    #[serde(default)]
    pub source_uri: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

/// 設定頁的清單：條目＋有幾段、幾段已經用目前的嵌入模型建好索引。
/// 匯入的檔案內文可能很長，清單不帶內文（body 是空字串）；節點的內文要用來判斷「內容已變更」，照常帶。
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct KbRow {
    #[serde(flatten)]
    pub entry: KbEntry,
    pub chunks: i64,
    pub indexed: i64,
}

/// 還沒有向量的段落（要送去給嵌入模型）
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Pending {
    pub entry_id: String,
    pub seq: i64,
    pub text: String,
}

/// 搜尋結果：每個條目最多留 per_entry 段（依相關度排序）
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct KbHit {
    pub entry_id: String,
    pub seq: i64,
    pub title: String,
    pub text: String,
    pub score: f32,
    pub source_kind: String,
    pub source_tab_id: Option<String>,
    pub source_node_id: Option<String>,
    pub source_label: Option<String>,
    pub source_uri: Option<String>,
}

const COLUMNS: &str = "id, title, body, source_kind, source_tab_id, source_node_id, source_label, source_uri, created_at, updated_at";

fn row(r: &Row) -> rusqlite::Result<KbEntry> {
    Ok(KbEntry {
        id: r.get(0)?,
        title: r.get(1)?,
        body: r.get(2)?,
        source_kind: r.get(3)?,
        source_tab_id: r.get(4)?,
        source_node_id: r.get(5)?,
        source_label: r.get(6)?,
        source_uri: r.get(7)?,
        created_at: r.get(8)?,
        updated_at: r.get(9)?,
    })
}

pub fn list(c: &Connection) -> Result<Vec<KbEntry>> {
    let mut st = c.prepare(&format!("SELECT {COLUMNS} FROM kb_entries ORDER BY updated_at DESC, id"))?;
    let rows = st.query_map([], row)?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// 設定頁用：每個條目有幾段、幾段已經用 model 建好向量
pub fn rows(c: &Connection, model: &str) -> Result<Vec<KbRow>> {
    let mut st = c.prepare(
        "SELECT e.id, e.title, CASE WHEN e.source_kind = 'node' OR e.source_node_id IS NOT NULL THEN e.body ELSE '' END, e.source_kind, e.source_tab_id, e.source_node_id, e.source_label, e.source_uri, e.created_at, e.updated_at,
                COUNT(k.seq), COALESCE(SUM(CASE WHEN k.model = ?1 AND k.vec IS NOT NULL THEN 1 ELSE 0 END), 0)
         FROM kb_entries e LEFT JOIN kb_chunks k ON k.entry_id = e.id
         GROUP BY e.id ORDER BY e.updated_at DESC, e.id",
    )?;
    let rows = st.query_map([model], |r| Ok(KbRow { entry: row(r)?, chunks: r.get(10)?, indexed: r.get(11)? }))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// 頁碼標記（`〔p.3〕`、`〔投影片 2〕`、`〔工作表 2〕`，前端 pageMark 產生的）單獨成一行
fn is_mark(s: &str) -> bool {
    let Some(inner) = s.strip_prefix('〔').and_then(|x| x.strip_suffix('〕')) else { return false };
    let num = inner.strip_prefix("p.").or_else(|| inner.strip_prefix("投影片")).or_else(|| inner.strip_prefix("工作表")).map(str::trim);
    num.is_some_and(|n| !n.is_empty() && n.chars().all(|ch| ch.is_ascii_digit()))
}

/// 把內文切成段落：先照空行與換行分，太長的段再照句號分，還是太長就硬切。每段前面加上標題，向量才知道在講什麼。
pub fn chunk(title: &str, body: &str) -> Vec<String> {
    let title = title.trim();
    let head = |s: &str| if title.is_empty() { s.to_string() } else { format!("{title}\n{s}") };
    let mut pieces: Vec<String> = Vec::new();
    for para in body.split('\n').map(str::trim).filter(|p| !p.is_empty()) {
        if para.chars().count() <= CHUNK_CHARS {
            pieces.push(para.to_string());
            continue;
        }
        // 太長的段落：照句子切
        let mut cur = String::new();
        for sentence in para.split_inclusive(['。', '！', '？', '.', '!', '?', '；', ';']) {
            if cur.chars().count() + sentence.chars().count() > CHUNK_CHARS && !cur.is_empty() {
                pieces.push(std::mem::take(&mut cur));
            }
            cur.push_str(sentence);
            // 一句就超過：硬切
            while cur.chars().count() > CHUNK_CHARS {
                let cut: String = cur.chars().take(CHUNK_CHARS).collect();
                cur = cur.chars().skip(CHUNK_CHARS).collect();
                pieces.push(cut);
            }
        }
        if !cur.trim().is_empty() {
            pieces.push(cur);
        }
    }
    // 把短的段落合併，盡量接近 CHUNK_CHARS。從頁面中間開始的段落補上目前的頁碼標記，查到時才知道出處在第幾頁
    let mut out: Vec<String> = Vec::new();
    let mut cur = String::new();
    let mut mark: Option<String> = None;
    for p in pieces {
        let is_m = is_mark(&p);
        if !cur.is_empty() && cur.chars().count() + 1 + p.chars().count() > CHUNK_CHARS {
            out.push(head(&cur));
            cur.clear();
        }
        if is_m {
            mark = Some(p.clone());
        } else if cur.is_empty() {
            if let Some(m) = &mark {
                cur.push_str(m);
            }
        }
        if !cur.is_empty() {
            cur.push('\n');
        }
        cur.push_str(&p);
    }
    if !cur.is_empty() {
        out.push(head(&cur));
    }
    if out.is_empty() && !title.is_empty() {
        out.push(title.to_string());
    }
    out
}

/// 重新切段：舊的段落與向量都丟掉
fn rechunk(c: &Connection, id: &str, title: &str, body: &str) -> Result<()> {
    c.execute("DELETE FROM kb_chunks WHERE entry_id = ?1", [id])?;
    for (i, text) in chunk(title, body).iter().enumerate() {
        c.execute("INSERT INTO kb_chunks (entry_id, seq, text) VALUES (?1, ?2, ?3)", params![id, i as i64 + 1, text])?;
    }
    Ok(())
}

/// 從節點寫入：同一個節點只有一筆，重新寫入時更新內容。呼叫端負責確認分頁沒有受密碼保護。
pub fn upsert_node(c: &Connection, tab_id: &str, node_id: &str, label: &str, title: &str, body: &str) -> Result<KbEntry> {
    if title.trim().is_empty() && body.trim().is_empty() {
        return invalid(tr!("節點是空的，沒有內容可以寫入", "This node is empty; there is nothing to save"));
    }
    if body.chars().count() > MAX_BODY {
        return invalid(trf!("內文超過 {} 字，不能寫入個人知識庫", "The content is over {} characters and can't be saved to the personal knowledge base", MAX_BODY));
    }
    let tx = c.unchecked_transaction()?;
    let now = now_ms();
    let existing: Option<String> = tx.query_row("SELECT id FROM kb_entries WHERE source_node_id = ?1", [node_id], |r| r.get(0)).optional()?;
    let id = match existing {
        Some(id) => {
            tx.execute(
                // 之前寫成檔案的（後來停止同步）：改回存在資料庫
                "UPDATE kb_entries SET title = ?2, body = ?3, source_kind = 'node', source_uri = NULL, source_tab_id = ?4, source_label = ?5, updated_at = ?6 WHERE id = ?1",
                params![id, title, body, tab_id, label, now],
            )?;
            id
        }
        None => {
            let id = new_id();
            tx.execute(
                "INSERT INTO kb_entries (id, title, body, source_kind, source_tab_id, source_node_id, source_label, source_uri, created_at, updated_at)
                 VALUES (?1, ?2, ?3, 'node', ?4, ?5, ?6, NULL, ?7, ?7)",
                params![id, title, body, tab_id, node_id, label, now],
            )?;
            id
        }
    };
    rechunk(&tx, &id, title, body)?;
    let e = tx.query_row(&format!("SELECT {COLUMNS} FROM kb_entries WHERE id = ?1"), [&id], row)?;
    tx.commit()?;
    Ok(e)
}

/// 匯入檔案：同一個路徑只有一筆，重新匯入時更新內容。title 是檔名；body 是前端抽出的文字（PDF、投影片帶頁碼標記）。
pub fn upsert_file(c: &Connection, uri: &str, title: &str, body: &str) -> Result<KbEntry> {
    if body.trim().is_empty() {
        return invalid(tr!("檔案裡沒有文字", "The file has no text"));
    }
    if body.chars().count() > MAX_FILE_BODY {
        return invalid(trf!("檔案超過 {} 字，不能匯入個人知識庫", "The file is over {} characters and can't be imported into the personal knowledge base", MAX_FILE_BODY));
    }
    let tx = c.unchecked_transaction()?;
    let now = now_ms();
    let existing: Option<String> = tx.query_row("SELECT id FROM kb_entries WHERE source_kind = 'file' AND source_uri = ?1", [uri], |r| r.get(0)).optional()?;
    let id = match existing {
        Some(id) => {
            // 節點寫出去的檔案：標題保留節點的標題（不換成檔名）
            tx.execute("UPDATE kb_entries SET title = CASE WHEN source_node_id IS NULL THEN ?2 ELSE title END, body = ?3, updated_at = ?4 WHERE id = ?1", params![id, title, body, now])?;
            id
        }
        None => {
            let id = new_id();
            tx.execute(
                "INSERT INTO kb_entries (id, title, body, source_kind, source_tab_id, source_node_id, source_label, source_uri, created_at, updated_at)
                 VALUES (?1, ?2, ?3, 'file', NULL, NULL, NULL, ?4, ?5, ?5)",
                params![id, title, body, uri, now],
            )?;
            id
        }
    };
    rechunk(&tx, &id, title, body)?;
    let e = tx.query_row(&format!("SELECT {COLUMNS} FROM kb_entries WHERE id = ?1"), [&id], row)?;
    tx.commit()?;
    Ok(e)
}

/// 節點寫成檔案時放在同步資料夾的哪個子資料夾（固定名稱，換語言也不變）
pub const NODE_DIR: &str = "nodes";
/// 節點寫成檔案的格式
pub const NOTE_EXTS: [&str; 3] = ["md", "txt", "json"];
/// JSON 筆記檔的格式名稱（data-format 原則 7：可以分享的檔案要有 format 與 version）
pub const NOTE_FORMAT: &str = "neurovault-note";

/// 節點寫成檔案：回傳（檔案內容, 存進知識庫的內文）。
/// 知識庫的內文要和之後同步重新匯入時抽出的文字一樣（md／txt 是整個檔案去掉頭尾空白；json 抽出「標題＋空行＋內文」），
/// 前端才能用它判斷節點有沒有改過（ai/kb-note.ts 的 noteText 和這裡一致）。
pub fn note_file(ext: &str, title: &str, body: &str, label: &str) -> (String, String) {
    let plain = format!("{title}\n\n{body}").trim().to_string();
    match ext {
        "json" => {
            let v = serde_json::json!({ "format": NOTE_FORMAT, "version": 1, "title": title, "body": body, "label": label });
            (serde_json::to_string_pretty(&v).unwrap_or_default() + "\n", plain)
        }
        "txt" => (plain.clone() + "\n", plain),
        _ => {
            let text = format!("# {title}\n\n{body}").trim().to_string();
            (text.clone() + "\n", text)
        }
    }
}

/// 檔名：拿掉 Windows 不能用的字元，最多 60 字
pub fn safe_name(s: &str) -> String {
    let cleaned: String = s.chars().map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { '_' } else { c }).take(60).collect();
    let t = cleaned.trim().trim_end_matches('.').trim();
    if t.is_empty() { "note".into() } else { t.into() }
}

/// 節點寫成檔案後的條目：來源種類是 file（路徑在同步資料夾），同時記下來源節點（可以跳回去、判斷內容有沒有變）。同一個節點只有一筆。
pub fn upsert_node_file(c: &Connection, tab_id: &str, node_id: &str, label: &str, title: &str, uri: &str, body: &str) -> Result<KbEntry> {
    if body.chars().count() > MAX_BODY {
        return invalid(trf!("內文超過 {} 字，不能寫入個人知識庫", "The content is over {} characters and can't be saved to the personal knowledge base", MAX_BODY));
    }
    let tx = c.unchecked_transaction()?;
    let now = now_ms();
    let existing: Option<String> = tx.query_row("SELECT id FROM kb_entries WHERE source_node_id = ?1", [node_id], |r| r.get(0)).optional()?;
    let id = match existing {
        Some(id) => {
            tx.execute(
                "UPDATE kb_entries SET title = ?2, body = ?3, source_kind = 'file', source_tab_id = ?4, source_label = ?5, source_uri = ?6, updated_at = ?7 WHERE id = ?1",
                params![id, title, body, tab_id, label, uri, now],
            )?;
            id
        }
        None => {
            let id = new_id();
            tx.execute(
                "INSERT INTO kb_entries (id, title, body, source_kind, source_tab_id, source_node_id, source_label, source_uri, created_at, updated_at)
                 VALUES (?1, ?2, ?3, 'file', ?4, ?5, ?6, ?7, ?8, ?8)",
                params![id, title, body, tab_id, node_id, label, uri, now],
            )?;
            id
        }
    };
    rechunk(&tx, &id, title, body)?;
    let e = tx.query_row(&format!("SELECT {COLUMNS} FROM kb_entries WHERE id = ?1"), [&id], row)?;
    tx.commit()?;
    Ok(e)
}

/// 從這個分頁寫出去的筆記檔（分頁加密時要一起刪掉，不留明文）
pub fn node_files_from_tab(c: &Connection, tab_id: &str) -> Result<Vec<String>> {
    let mut st = c.prepare("SELECT source_uri FROM kb_entries WHERE source_tab_id = ?1 AND source_kind = 'file' AND source_node_id IS NOT NULL AND source_uri IS NOT NULL")?;
    let rows = st.query_map([tab_id], |r| r.get(0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// 記下匯入時檔案的修改時間與大小（同步資料夾用來判斷有沒有改過；略過的檔案也記，沒改就不再重試）
pub fn record_file(c: &Connection, uri: &str, mtime: i64, size: i64) -> Result<()> {
    c.execute(
        "INSERT INTO kb_files (uri, mtime, size) VALUES (?1, ?2, ?3) ON CONFLICT(uri) DO UPDATE SET mtime = ?2, size = ?3",
        params![uri, mtime, size],
    )?;
    Ok(())
}

/// 上次匯入時檔案的（修改時間, 大小）
pub fn file_state(c: &Connection, uri: &str) -> Result<Option<(i64, i64)>> {
    Ok(c.query_row("SELECT mtime, size FROM kb_files WHERE uri = ?1", [uri], |r| Ok((r.get(0)?, r.get(1)?))).optional()?)
}

/// 匯入的檔案條目：（id, 路徑）
pub fn file_entries(c: &Connection) -> Result<Vec<(String, String)>> {
    let mut st = c.prepare("SELECT id, source_uri FROM kb_entries WHERE source_kind = 'file' AND source_uri IS NOT NULL")?;
    let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// 檔案從同步資料夾消失：條目與記錄都刪掉
pub fn remove_files(c: &Connection, ids: &[String]) -> Result<usize> {
    let tx = c.unchecked_transaction()?;
    for id in ids {
        tx.execute("DELETE FROM kb_files WHERE uri = (SELECT source_uri FROM kb_entries WHERE id = ?1 AND source_kind = 'file')", [id])?;
    }
    tx.commit()?;
    delete(c, ids)
}

pub fn get(c: &Connection, id: &str) -> Result<Option<KbEntry>> {
    Ok(c.query_row(&format!("SELECT {COLUMNS} FROM kb_entries WHERE id = ?1"), [id], row).optional()?)
}

pub fn delete(c: &Connection, ids: &[String]) -> Result<usize> {
    let tx = c.unchecked_transaction()?;
    let mut n = 0;
    for id in ids {
        tx.execute("DELETE FROM kb_chunks WHERE entry_id = ?1", [id])?;
        n += tx.execute("DELETE FROM kb_entries WHERE id = ?1", [id])?;
    }
    tx.commit()?;
    Ok(n)
}

/// 從這個分頁寫入了幾筆（分頁要加密前先告訴使用者）
pub fn count_from_tab(c: &Connection, tab_id: &str) -> Result<i64> {
    Ok(c.query_row("SELECT COUNT(*) FROM kb_entries WHERE source_tab_id = ?1", [tab_id], |r| r.get(0))?)
}

/// 分頁加密時：從它寫入的條目一起移除，不留明文副本
pub fn delete_from_tab(c: &Connection, tab_id: &str) -> Result<usize> {
    let ids: Vec<String> = c.prepare("SELECT id FROM kb_entries WHERE source_tab_id = ?1")?.query_map([tab_id], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
    delete(c, &ids)
}

/// 還沒有 model 向量的段落，最多 limit 段
pub fn pending(c: &Connection, model: &str, limit: usize) -> Result<Vec<Pending>> {
    let mut st = c.prepare("SELECT entry_id, seq, text FROM kb_chunks WHERE vec IS NULL OR model IS NULL OR model != ?1 ORDER BY entry_id, seq LIMIT ?2")?;
    let rows = st.query_map(params![model, limit as i64], |r| Ok(Pending { entry_id: r.get(0)?, seq: r.get(1)?, text: r.get(2)? }))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// 還有幾段沒有 model 的向量
pub fn pending_count(c: &Connection, model: &str) -> Result<i64> {
    Ok(c.query_row("SELECT COUNT(*) FROM kb_chunks WHERE vec IS NULL OR model IS NULL OR model != ?1", [model], |r| r.get(0))?)
}

fn normalize(v: &[f32]) -> Vec<f32> {
    let len = v.iter().map(|x| x * x).sum::<f32>().sqrt();
    if len == 0.0 { v.to_vec() } else { v.iter().map(|x| x / len).collect() }
}

fn to_blob(v: &[f32]) -> Vec<u8> {
    v.iter().flat_map(|x| x.to_le_bytes()).collect()
}

fn from_blob(b: &[u8]) -> Vec<f32> {
    b.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect()
}

/// 寫入向量（正規化成長度 1，搜尋時內積就是餘弦相似度）。段落在這段時間被改掉了就略過。
pub fn set_vectors(c: &Connection, model: &str, items: &[(Pending, Vec<f32>)]) -> Result<()> {
    let tx = c.unchecked_transaction()?;
    for (p, v) in items {
        tx.execute(
            "UPDATE kb_chunks SET model = ?4, vec = ?5 WHERE entry_id = ?1 AND seq = ?2 AND text = ?3",
            params![p.entry_id, p.seq, p.text, model, to_blob(&normalize(v))],
        )?;
    }
    tx.commit()?;
    Ok(())
}

/// 重新建立索引：清掉全部向量
pub fn clear_vectors(c: &Connection) -> Result<()> {
    c.execute("UPDATE kb_chunks SET model = NULL, vec = NULL", [])?;
    Ok(())
}

/// 清掉這些條目的向量（管理視窗的「重建索引」）
pub fn clear_vectors_for(c: &Connection, ids: &[String]) -> Result<()> {
    let tx = c.unchecked_transaction()?;
    for id in ids {
        tx.execute("UPDATE kb_chunks SET model = NULL, vec = NULL WHERE entry_id = ?1", [id])?;
    }
    tx.commit()?;
    Ok(())
}

/// 用查詢的向量找最相關的 k 段，每個條目最多 per_entry 段（一份長文件可能有好幾段都相關）。只看 model 建立的向量。
pub fn search(c: &Connection, model: &str, query: &[f32], k: usize, per_entry: usize) -> Result<Vec<KbHit>> {
    let q = normalize(query);
    let mut st = c.prepare("SELECT entry_id, seq, text, vec FROM kb_chunks WHERE model = ?1 AND vec IS NOT NULL")?;
    let mut scored: Vec<(f32, String, i64, String)> = st
        .query_map([model], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, String>(2)?, r.get::<_, Vec<u8>>(3)?)))?
        .filter_map(|x| x.ok())
        .filter_map(|(id, seq, text, blob)| {
            let v = from_blob(&blob);
            // 維度不同（例如換過模型名稱相同但版本不同）時略過
            (v.len() == q.len()).then(|| (v.iter().zip(&q).map(|(a, b)| a * b).sum::<f32>(), id, seq, text))
        })
        .collect();
    scored.sort_by(|a, b| b.0.total_cmp(&a.0));
    let mut taken: HashMap<String, usize> = HashMap::new();
    let mut out = Vec::new();
    for (score, id, seq, text) in scored {
        if out.len() >= k {
            break;
        }
        let n = taken.entry(id.clone()).or_insert(0);
        if *n >= per_entry.max(1) {
            continue;
        }
        *n += 1;
        let e = c.query_row(&format!("SELECT {COLUMNS} FROM kb_entries WHERE id = ?1"), [&id], row).optional()?;
        if let Some(e) = e {
            out.push(KbHit {
                entry_id: e.id,
                seq,
                title: e.title,
                text,
                score,
                source_kind: e.source_kind,
                source_tab_id: e.source_tab_id,
                source_node_id: e.source_node_id,
                source_label: e.source_label,
                source_uri: e.source_uri,
            });
        }
    }
    Ok(out)
}

/// 匯入完整備份：寫入條目並重新切段（向量要重建）。id 重複的略過，回傳寫入幾筆。
pub fn insert_all(c: &Connection, list: &[KbEntry]) -> Result<usize> {
    let mut n = 0;
    for e in list {
        let added = c.execute(
            "INSERT OR IGNORE INTO kb_entries (id, title, body, source_kind, source_tab_id, source_node_id, source_label, source_uri, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![e.id, e.title, e.body, e.source_kind, e.source_tab_id, e.source_node_id, e.source_label, e.source_uri, e.created_at, e.updated_at],
        )?;
        if added > 0 {
            rechunk(c, &e.id, &e.title, &e.body)?;
            n += 1;
        }
    }
    Ok(n)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::open_in_memory;

    #[test]
    fn chunks_short_and_long_text() {
        assert_eq!(chunk("蘋果", "紅色的水果"), vec!["蘋果\n紅色的水果"]);
        assert_eq!(chunk("只有標題", ""), vec!["只有標題"]);
        // 短段落合併成一段
        assert_eq!(chunk("T", "一\n\n二\n三"), vec!["T\n一\n二\n三"]);
        // 太長的段落照句子切，每段不超過上限（加上標題）
        let long = "這是一句話。".repeat(300);
        let parts = chunk("長文", &long);
        assert!(parts.len() > 1);
        assert!(parts.iter().all(|p| p.starts_with("長文\n") && p.chars().count() <= CHUNK_CHARS + 3));
        // 沒有句號也會硬切
        let parts = chunk("", &"字".repeat(1500));
        assert_eq!(parts.iter().map(|p| p.chars().count()).collect::<Vec<_>>(), vec![600, 600, 300]);
    }

    #[test]
    fn upsert_from_node_keeps_one_entry_and_rechunks() {
        let c = open_in_memory().unwrap();
        let a = upsert_node(&c, "t1", "n1", "N-01", "蘋果", "紅色").unwrap();
        let p = pending(&c, "m", 10).unwrap();
        assert_eq!(p.len(), 1);
        set_vectors(&c, "m", &[(p[0].clone(), vec![3.0, 4.0])]).unwrap();
        assert_eq!(pending_count(&c, "m").unwrap(), 0);
        // 重新寫入：同一筆、內容更新、向量清掉
        let b = upsert_node(&c, "t1", "n1", "N-01", "蘋果", "綠色").unwrap();
        assert_eq!(a.id, b.id);
        assert_eq!(b.body, "綠色");
        assert_eq!(list(&c).unwrap().len(), 1);
        assert_eq!(pending_count(&c, "m").unwrap(), 1);
        assert!(upsert_node(&c, "t1", "n2", "N-02", " ", "").is_err());
    }

    #[test]
    fn search_finds_most_similar_entry_and_ignores_other_models() {
        let c = open_in_memory().unwrap();
        upsert_node(&c, "t", "a", "N-01", "貓", "會喵喵叫").unwrap();
        upsert_node(&c, "t", "b", "N-02", "狗", "會汪汪叫").unwrap();
        let p = pending(&c, "m", 10).unwrap();
        let vecs: Vec<(Pending, Vec<f32>)> = p.iter().map(|x| (x.clone(), if x.text.starts_with('貓') { vec![1.0, 0.0] } else { vec![0.0, 2.0] })).collect();
        set_vectors(&c, "m", &vecs).unwrap();
        let hits = search(&c, "m", &[0.1, 0.9], 5, 1).unwrap();
        assert_eq!(hits.iter().map(|h| h.title.as_str()).collect::<Vec<_>>(), vec!["狗", "貓"]);
        assert!((hits[0].score - 0.9939).abs() < 0.001);
        assert_eq!(hits[0].source_label.as_deref(), Some("N-02"));
        assert!(search(&c, "other", &[0.1, 0.9], 5, 1).unwrap().is_empty());
        // 換模型：全部要重建
        assert_eq!(pending_count(&c, "other").unwrap(), 2);
        clear_vectors(&c).unwrap();
        assert_eq!(pending_count(&c, "m").unwrap(), 2);
    }

    #[test]
    fn chunks_carry_the_page_they_start_on() {
        let page = |n: usize| format!("〔p.{n}〕
{}", "這是一句話。".repeat(150));
        let parts = chunk("書.pdf", &format!("{}

{}", page(1), page(2)));
        assert!(parts.len() >= 3);
        // 每段開頭（標題之後）都是所在頁的標記
        assert!(parts.iter().all(|p| p.starts_with("書.pdf
〔p.")), "{parts:?}");
        assert!(parts.last().unwrap().starts_with("書.pdf
〔p.2〕"));
        assert!(is_mark("〔投影片 12〕") && is_mark("〔p.3〕") && is_mark("〔工作表 2〕") && !is_mark("〔p.〕") && !is_mark("〔註〕"));
    }

    #[test]
    fn upsert_file_keeps_one_entry_per_path() {
        let c = open_in_memory().unwrap();
        let a = upsert_file(&c, "C:/a.md", "a.md", "第一版").unwrap();
        assert_eq!((a.source_kind.as_str(), a.source_uri.as_deref()), ("file", Some("C:/a.md")));
        let b = upsert_file(&c, "C:/a.md", "a.md", "第二版").unwrap();
        assert_eq!(a.id, b.id);
        assert_eq!(get(&c, &a.id).unwrap().unwrap().body, "第二版");
        assert!(upsert_file(&c, "C:/b.md", "b.md", "  ").is_err());
        // 清單不帶檔案的內文，節點的照帶
        upsert_node(&c, "t", "n", "N-01", "節點", "內文").unwrap();
        let r = rows(&c, "m").unwrap();
        assert_eq!(r.len(), 2);
        assert_eq!(r.iter().find(|x| x.entry.source_kind == "file").unwrap().entry.body, "");
        assert_eq!(r.iter().find(|x| x.entry.source_kind == "node").unwrap().entry.body, "內文");
        assert!(r.iter().all(|x| x.chunks == 1 && x.indexed == 0));
    }

    #[test]
    fn search_can_return_several_passages_of_one_entry() {
        let c = open_in_memory().unwrap();
        let long = format!("〔p.1〕
{}

〔p.2〕
{}", "甲".repeat(590), "乙".repeat(590));
        upsert_file(&c, "C:/a.pdf", "a.pdf", &long).unwrap();
        upsert_node(&c, "t", "n", "N-01", "丙", "丙").unwrap();
        let p = pending(&c, "m", 10).unwrap();
        let vecs: Vec<(Pending, Vec<f32>)> = p.iter().map(|x| (x.clone(), if x.text.contains('甲') { vec![1.0, 0.1] } else if x.text.contains('乙') { vec![1.0, 0.3] } else { vec![0.0, 1.0] })).collect();
        set_vectors(&c, "m", &vecs).unwrap();
        let two = search(&c, "m", &[1.0, 0.0], 5, 2).unwrap();
        assert_eq!(two.iter().map(|h| (h.title.as_str(), h.seq)).collect::<Vec<_>>(), vec![("a.pdf", 1), ("a.pdf", 2), ("丙", 1)]);
        assert_eq!(two[0].source_uri.as_deref(), Some("C:/a.pdf"));
        let one = search(&c, "m", &[1.0, 0.0], 5, 1).unwrap();
        assert_eq!(one.len(), 2);
    }

    #[test]
    fn node_written_as_file_keeps_its_node_and_title() {
        assert_eq!(note_file("md", "蛋糕", "烤 160 度", "N-01"), ("# 蛋糕\n\n烤 160 度\n".into(), "# 蛋糕\n\n烤 160 度".into()));
        assert_eq!(note_file("txt", "蛋糕", "", "N-01").1, "蛋糕");
        let (j, b) = note_file("json", "蛋糕", "烤", "N-01");
        assert!(j.contains("\"format\": \"neurovault-note\"") && j.contains("\"version\": 1"));
        assert_eq!(b, "蛋糕\n\n烤");
        assert_eq!(safe_name(" a/b:c? "), "a_b_c_");
        assert_eq!(safe_name("..."), "note");

        let c = open_in_memory().unwrap();
        let e = upsert_node_file(&c, "t", "n1", "N-01", "蛋糕", "C:/KB/nodes/蛋糕 (N-01).md", "# 蛋糕").unwrap();
        assert_eq!((e.source_kind.as_str(), e.source_node_id.as_deref()), ("file", Some("n1")));
        // 同步重新匯入（使用者在外面改了檔案）：內文更新、標題保留節點的
        upsert_file(&c, "C:/KB/nodes/蛋糕 (N-01).md", "蛋糕 (N-01).md", "# 蛋糕\n\n改過").unwrap();
        let r = rows(&c, "m").unwrap();
        assert_eq!((r[0].entry.title.as_str(), r[0].entry.body.as_str()), ("蛋糕", "# 蛋糕\n\n改過"));
        assert_eq!(node_files_from_tab(&c, "t").unwrap(), vec!["C:/KB/nodes/蛋糕 (N-01).md".to_string()]);
        // 停止同步後改寫進資料庫：同一筆，改回 node
        let e2 = upsert_node(&c, "t", "n1", "N-01", "蛋糕", "內文").unwrap();
        assert_eq!((e2.id, e2.source_kind.as_str(), e2.source_uri), (e.id, "node", None));
    }

    #[test]
    fn file_state_is_recorded_and_removed_with_the_entry() {
        let c = open_in_memory().unwrap();
        let e = upsert_file(&c, "C:/a.md", "a.md", "內容").unwrap();
        assert_eq!(file_state(&c, "C:/a.md").unwrap(), None);
        record_file(&c, "C:/a.md", 10, 3).unwrap();
        record_file(&c, "C:/a.md", 20, 4).unwrap();
        assert_eq!(file_state(&c, "C:/a.md").unwrap(), Some((20, 4)));
        assert_eq!(file_entries(&c).unwrap(), vec![(e.id.clone(), "C:/a.md".to_string())]);
        // 手動從清單刪除：記錄留著（沒改過的檔案同步時不會再加回來）
        delete(&c, &[e.id.clone()]).unwrap();
        assert_eq!(file_state(&c, "C:/a.md").unwrap(), Some((20, 4)));
        // 檔案消失：條目與記錄都刪
        let e = upsert_file(&c, "C:/a.md", "a.md", "內容").unwrap();
        assert_eq!(remove_files(&c, &[e.id]).unwrap(), 1);
        assert_eq!(file_state(&c, "C:/a.md").unwrap(), None);
    }

    #[test]
    fn delete_from_tab_removes_entries_and_chunks() {
        let c = open_in_memory().unwrap();
        upsert_node(&c, "t1", "a", "N-01", "A", "a").unwrap();
        upsert_node(&c, "t2", "b", "N-01", "B", "b").unwrap();
        assert_eq!(count_from_tab(&c, "t1").unwrap(), 1);
        assert_eq!(delete_from_tab(&c, "t1").unwrap(), 1);
        assert_eq!(list(&c).unwrap().iter().map(|e| e.title.as_str()).collect::<Vec<_>>(), vec!["B"]);
        let n: i64 = c.query_row("SELECT COUNT(*) FROM kb_chunks", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
    }
}

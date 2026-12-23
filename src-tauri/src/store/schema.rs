use rusqlite::{params, Connection};

use super::error::{invalid, Result};
use super::now_ms;

/// 目前的資料庫結構版本（`PRAGMA user_version`），與匯出格式的 version 分開計算。
pub const CURRENT: i32 = 12;

const V1: &str = include_str!("schema.sql");
/// v2：對話紀錄
const V2: &str = include_str!("schema_v2.sql");
/// v3：文件節點類型、對話附檔
const V3: &str = include_str!("schema_v3.sql");
/// v4：程式碼節點類型、seq 依編號前綴各自計算
const V4: &str = include_str!("schema_v4.sql");
/// v5：對話搬家（對話的來源）
const V5: &str = include_str!("schema_v5.sql");
/// v6：對話整理的路徑關係 next
const V6: &str = include_str!("schema_v6.sql");
/// v7：個人知識庫（kb_entries、kb_chunks）
const V7: &str = include_str!("schema_v7.sql");
/// v8：個人知識庫的同步資料夾（kb_files，快取）
const V8: &str = include_str!("schema_v8.sql");
/// v9：對話節點類型
const V9: &str = include_str!("schema_v9.sql");
/// v10：書僮的對話（對話的 node_id、訊息的 quote）
const V10: &str = include_str!("schema_v10.sql");
/// v11：問題解決（問題、原因、解法節點與狀態，三種有方向的關係）
const V11: &str = include_str!("schema_v11.sql");
/// v12：問題節點改用自己的 Q 編號
const V12: &str = include_str!("schema_v12.sql");

/// 把資料庫升級到目前的結構版本。每一版的升級都在一個交易中完成。
pub fn migrate(c: &Connection) -> Result<()> {
    let v: i32 = c.pragma_query_value(None, "user_version", |r| r.get(0))?;
    if v > CURRENT {
        return invalid(trf!("這個知識庫的版本（{v}）比程式新，請先更新程式", "This vault's version ({v}) is newer than the app. Please update the app first."));
    }
    if v < 1 {
        let tx = c.unchecked_transaction()?;
        tx.execute_batch(V1)?;
        seed_builtin_types(&tx)?;
        tx.pragma_update(None, "user_version", 1)?;
        tx.commit()?;
    }
    if v < 2 {
        let tx = c.unchecked_transaction()?;
        tx.execute_batch(V2)?;
        tx.pragma_update(None, "user_version", 2)?;
        tx.commit()?;
    }
    if v < 3 {
        let tx = c.unchecked_transaction()?;
        tx.execute_batch(V3)?;
        tx.pragma_update(None, "user_version", 3)?;
        tx.commit()?;
    }
    if v < 4 {
        let tx = c.unchecked_transaction()?;
        tx.execute_batch(V4)?;
        tx.pragma_update(None, "user_version", 4)?;
        tx.commit()?;
    }
    if v < 5 {
        let tx = c.unchecked_transaction()?;
        tx.execute_batch(V5)?;
        tx.pragma_update(None, "user_version", 5)?;
        tx.commit()?;
    }
    if v < 6 {
        let tx = c.unchecked_transaction()?;
        tx.execute_batch(V6)?;
        tx.pragma_update(None, "user_version", 6)?;
        tx.commit()?;
    }
    if v < 7 {
        let tx = c.unchecked_transaction()?;
        tx.execute_batch(V7)?;
        tx.pragma_update(None, "user_version", 7)?;
        tx.commit()?;
    }
    if v < 8 {
        let tx = c.unchecked_transaction()?;
        tx.execute_batch(V8)?;
        tx.pragma_update(None, "user_version", 8)?;
        tx.commit()?;
    }
    if v < 9 {
        let tx = c.unchecked_transaction()?;
        tx.execute_batch(V9)?;
        tx.pragma_update(None, "user_version", 9)?;
        tx.commit()?;
    }
    if v < 10 {
        let tx = c.unchecked_transaction()?;
        tx.execute_batch(V10)?;
        tx.pragma_update(None, "user_version", 10)?;
        tx.commit()?;
    }
    if v < 11 {
        let tx = c.unchecked_transaction()?;
        tx.execute_batch(V11)?;
        tx.pragma_update(None, "user_version", 11)?;
        tx.commit()?;
    }
    if v < 12 {
        let tx = c.unchecked_transaction()?;
        tx.execute_batch(V12)?;
        tx.pragma_update(None, "user_version", 12)?;
        tx.commit()?;
    }
    Ok(())
}

/// v1 的內建類型（docs/data-format.md §2.7）。
fn seed_builtin_types(c: &Connection) -> Result<()> {
    let now = now_ms();
    let types = [
        ("note", "node", "筆記", false),
        ("document", "node", "文件", false),
        ("related", "relation", "相關", false),
    ];
    for (key, applies_to, name, directed) in types {
        c.execute(
            "INSERT INTO types (key, applies_to, name, directed, color, builtin, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, NULL, 1, ?5, ?5)",
            params![key, applies_to, name, directed, now],
        )?;
    }
    Ok(())
}

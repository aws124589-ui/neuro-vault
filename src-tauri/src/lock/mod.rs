//! 密碼鎖（docs/data-format.md §3）。加密與解密只發生在這個模組。
//!
//! - 主資料庫（磁碟）：鎖定分頁只有分頁列（名稱、順序）與密文（tab_secrets）。
//! - 記憶體資料庫：解鎖中的分頁的明文，結構和主資料庫完全相同。
//!   資料存取層依分頁選擇連線，功能模組不需要知道資料在哪裡。
//! - DEK（資料金鑰）只在有分頁解鎖時留在記憶體；全部重新上鎖時清掉。

pub mod crypto;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::store::attachments;
use crate::store::chats::{self, Chat, ChatMessage};
use crate::store::content::{self, TabContent};
use crate::store::error::invalid;
use crate::store::tabs::{self, Camera, Point};
use crate::store::transfer::{self, Citation};
use crate::store::{nodes, now_ms, relations, Error, Result};
use crypto::{Key, KdfParams};

/// 密碼等級（§3.5）。
pub const LEVEL_BASIC: &str = "basic";
pub const LEVEL_STRONG: &str = "strong";
/// 真正加密的密碼長度（字元數）：至少 8、最多 128（Argon2id 吃得下任何長度，上限只是避免貼錯一大段文字）
pub const STRONG_MIN: usize = 8;
pub const STRONG_MAX: usize = 128;

const DEK_AAD: &[u8] = b"neurovault-dek-v1";
const MAX_FAILS: u32 = 5;
const LOCKOUT_MS: i64 = 30_000;

/// 這次執行期間的解鎖狀態（不儲存）。
#[derive(Default)]
pub struct Session {
    dek: Option<Key>,
    fails: u32,
    lockout_until: i64,
}

impl Session {
    /// 清掉記憶體中的金鑰（Zeroizing 會把內容清零）。
    pub fn forget_key(&mut self) {
        self.dek = None;
    }

    /// 改用這把金鑰（匯入時目前的知識庫沒有密碼、沿用備份的密碼）
    pub fn use_key(&mut self, k: Key) {
        self.dek = Some(k);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CryptoRow {
    level: String,
    kdf: String,
    kdf_params: KdfParams,
    salt: String,
    wrapped_dek: String,
    wrap_nonce: String,
}

fn load_crypto(main: &Connection) -> Result<Option<CryptoRow>> {
    Ok(main
        .query_row("SELECT level, kdf, kdf_params, salt, wrapped_dek, wrap_nonce FROM vault_crypto WHERE id = 1", [], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get(3)?, r.get(4)?, r.get(5)?))
        })
        .optional()?
        .map(|(level, kdf, params, salt, wrapped_dek, wrap_nonce)| CryptoRow {
            level,
            kdf,
            kdf_params: serde_json::from_str(&params).unwrap_or(crypto::DEFAULT_KDF),
            salt,
            wrapped_dek,
            wrap_nonce,
        }))
}

/// vault_crypto 的內容（匯出時用）。
pub fn crypto_json(main: &Connection) -> Result<Option<serde_json::Value>> {
    Ok(load_crypto(main)?.map(|r| serde_json::to_value(r).unwrap_or_default()))
}

fn save_crypto(main: &Connection, level: &str, password: &str, dek: &Key) -> Result<()> {
    let salt = crypto::random::<16>();
    let kek = crypto::derive_kek(password, &salt, &crypto::DEFAULT_KDF)?;
    let (nonce, wrapped) = crypto::seal(&kek, &dek[..], DEK_AAD)?;
    let now = now_ms();
    main.execute(
        "INSERT INTO vault_crypto (id, level, kdf, kdf_params, salt, wrapped_dek, wrap_nonce, created_at, updated_at)
         VALUES (1, ?1, 'argon2id', ?2, ?3, ?4, ?5, ?6, ?6)
         ON CONFLICT (id) DO UPDATE SET level = excluded.level, kdf_params = excluded.kdf_params, salt = excluded.salt,
           wrapped_dek = excluded.wrapped_dek, wrap_nonce = excluded.wrap_nonce, updated_at = excluded.updated_at",
        params![level, serde_json::to_string(&crypto::DEFAULT_KDF).unwrap_or_default(), crypto::b64(&salt), crypto::b64(&wrapped), crypto::b64(&nonce), now],
    )?;
    Ok(())
}

pub fn level(main: &Connection) -> Result<Option<String>> {
    Ok(load_crypto(main)?.map(|r| r.level))
}

/// 密碼規則（§3.5）：簡易加密 4–8 位數字；真正加密至少 8 個字元。
pub fn validate(level: &str, password: &str) -> Result<()> {
    match level {
        LEVEL_BASIC if password.len() >= 4 && password.len() <= 8 && password.chars().all(|c| c.is_ascii_digit()) => Ok(()),
        LEVEL_BASIC => invalid(tr!("簡易加密的密碼必須是 4～8 位數字", "A basic-encryption password must be 4–8 digits")),
        LEVEL_STRONG if (STRONG_MIN..=STRONG_MAX).contains(&password.chars().count()) => Ok(()),
        LEVEL_STRONG => invalid(tr!("真正加密的密碼要 8～128 個字元", "A strong-encryption password must be 8–128 characters")),
        _ => invalid(trf!("不認得的加密等級：{level}", "Unknown encryption level: {level}")),
    }
}

/// 第一次設定密碼：產生新的資料金鑰，用密碼包裝後保存。成功後金鑰留在這次的 session 裡。
pub fn set_password(main: &Connection, s: &mut Session, level: &str, password: &str) -> Result<()> {
    if load_crypto(main)?.is_some() {
        return invalid(tr!("已經設定過密碼", "A password is already set"));
    }
    validate(level, password)?;
    let dek = crypto::random_key();
    save_crypto(main, level, password, &dek)?;
    s.dek = Some(dek);
    Ok(())
}

/// 用密碼取得資料金鑰。連續錯 5 次要等 30 秒（兩種等級都適用）。
pub fn unlock_key(main: &Connection, s: &mut Session, password: &str) -> Result<()> {
    let row = load_crypto(main)?.ok_or_else(|| Error::Invalid(tr!("還沒有設定密碼", "No password is set").into()))?;
    let k = unwrap_dek(s, &row, password)?;
    s.dek = Some(k);
    Ok(())
}

/// 用密碼解開包裝過的資料金鑰；錯誤次數算在這次的 session（解鎖與匯入備份共用同一個限制）
fn unwrap_dek(s: &mut Session, row: &CryptoRow, password: &str) -> Result<Key> {
    let now = now_ms();
    if now < s.lockout_until {
        return invalid(trf!("嘗試次數過多，請 {} 秒後再試", "Too many attempts. Try again in {} seconds.", (s.lockout_until - now + 999) / 1000));
    }
    let kek = crypto::derive_kek(password, &crypto::unb64(&row.salt)?, &row.kdf_params)?;
    match crypto::open(&kek, &crypto::unb64(&row.wrap_nonce)?, &crypto::unb64(&row.wrapped_dek)?, DEK_AAD) {
        Ok(bytes) if bytes.len() == 32 => {
            let mut k = crypto::random_key();
            k.copy_from_slice(&bytes);
            s.fails = 0;
            Ok(k)
        }
        _ => {
            s.fails += 1;
            if s.fails >= MAX_FAILS {
                s.fails = 0;
                s.lockout_until = now + LOCKOUT_MS;
                invalid(tr!("密碼錯誤 5 次，請 30 秒後再試", "Wrong password 5 times. Try again in 30 seconds."))
            } else {
                invalid(trf!("密碼錯誤（{} / {MAX_FAILS}）", "Wrong password ({} / {MAX_FAILS})", s.fails))
            }
        }
    }
}

/// 高風險操作（永久解除保護、刪除加密分頁）前重新確認密碼：即使金鑰已經在 session 裡也要輸入。
/// 錯誤次數和解鎖共用。密碼正確時，session 裡還沒有金鑰就順便放進去。
pub fn confirm(main: &Connection, s: &mut Session, password: &str) -> Result<()> {
    let row = load_crypto(main)?.ok_or_else(|| Error::Invalid(tr!("還沒有設定密碼", "No password is set").into()))?;
    let k = unwrap_dek(s, &row, password)?;
    if s.dek.is_none() {
        s.dek = Some(k);
    }
    Ok(())
}

/// 確保有資料金鑰：已經在 session 裡就直接用，否則用密碼解開。
pub fn ensure_key(main: &Connection, s: &mut Session, password: Option<&str>) -> Result<()> {
    if s.dek.is_some() {
        return Ok(());
    }
    match password {
        Some(p) => unlock_key(main, s, p),
        None => Err(Error::Invalid(tr!("需要密碼", "Password required").into())),
    }
}

fn key(s: &Session) -> Result<&Key> {
    s.dek.as_ref().ok_or_else(|| Error::Invalid(tr!("需要密碼", "Password required").into()))
}

/// 更換密碼或切換等級：驗證舊密碼後，用新密碼重新包裝同一把資料金鑰，不必重新加密資料。
pub fn change_password(main: &Connection, s: &mut Session, old: &str, level: &str, new: &str) -> Result<()> {
    validate(level, new)?;
    s.dek = None;
    unlock_key(main, s, old)?;
    save_crypto(main, level, new, key(s)?)
}

/// 移除密碼：必須先解除所有鎖定的分頁。
pub fn remove_password(main: &Connection, s: &mut Session, password: &str) -> Result<()> {
    let locked: i64 = main.query_row("SELECT COUNT(*) FROM tabs WHERE locked = 1", [], |r| r.get(0))?;
    if locked > 0 {
        return invalid(tr!("還有鎖定的分頁，請先解除它們的保護", "Some tabs are still locked. Remove their protection first."));
    }
    s.dek = None;
    unlock_key(main, s, password)?;
    main.execute("DELETE FROM vault_crypto", [])?;
    s.dek = None;
    Ok(())
}

// ---- 分頁內容 ↔ 密文 ----

/// 加密前的分頁內容（§3.2）。
#[derive(Serialize, Deserialize)]
struct SecretContent {
    anchor: Point,
    camera: Option<Camera>,
    content: TabContent,
    citations: Vec<Citation>,
    /// 對話紀錄（舊的密文沒有這兩個欄位，讀成空的）
    #[serde(default)]
    chats: Vec<Chat>,
    #[serde(default)]
    chat_messages: Vec<ChatMessage>,
}

fn aad(tab_id: &str) -> Vec<u8> {
    format!("{tab_id}:v4").into_bytes()
}

fn read_content(c: &Connection, tab_id: &str) -> Result<SecretContent> {
    let tab = tabs::get(c, tab_id)?;
    let (chat_list, chat_messages) = chats::of_tab(c, tab_id)?;
    Ok(SecretContent {
        chats: chat_list,
        chat_messages,
        anchor: tab.anchor,
        camera: tab.camera,
        content: TabContent {
            nodes: nodes::list(c, tab_id)?,
            relations: relations::list(c, tab_id)?,
            zones: tab.zones,
            sources: attachments::sources_of_tab(c, tab_id)?,
            attachments: attachments::attachments_of_tab(c, tab_id)?,
            citations: transfer::citations_of_tab(c, tab_id)?,
        },
        citations: transfer::citations_of_tab(c, tab_id)?,
    })
}

/// 把內容寫進某個連線的分頁（分頁列必須已經存在）。
fn write_content(c: &Connection, tab_id: &str, sc: &SecretContent) -> Result<()> {
    content::replace_in(c, tab_id, &sc.content)?;
    c.execute(
        "DELETE FROM citations WHERE target_id IN (SELECT id FROM nodes WHERE tab_id = ?1)
            OR target_id IN (SELECT id FROM relations WHERE tab_id = ?1)
            OR source_id IN (SELECT id FROM sources WHERE tab_id = ?1)",
        [tab_id],
    )?;
    transfer::insert_citations(c, &sc.citations)?;
    chats::delete_of_tab(c, tab_id)?;
    let own: Vec<Chat> = sc.chats.iter().filter(|ch| ch.tab_id == tab_id).cloned().collect();
    chats::insert_all(c, &own, &sc.chat_messages)?;
    c.execute(
        "UPDATE tabs SET anchor_x = ?2, anchor_y = ?3, camera_x = ?4, camera_y = ?5, camera_z = ?6 WHERE id = ?1",
        params![tab_id, sc.anchor.x, sc.anchor.y, sc.camera.map(|v| v.x), sc.camera.map(|v| v.y), sc.camera.map(|v| v.z)],
    )?;
    Ok(())
}

/// 把 src 連線裡的分頁內容加密，寫進主資料庫的 tab_secrets。
pub fn persist(main: &Connection, src: &Connection, s: &Session, tab_id: &str) -> Result<()> {
    let sc = read_content(src, tab_id)?;
    let plain = zeroize::Zeroizing::new(serde_json::to_vec(&sc).map_err(|e| Error::Invalid(trf!("無法序列化：{e}", "Can't serialize: {e}")))?);
    let (nonce, ct) = crypto::seal(key(s)?, &plain, &aad(tab_id))?;
    main.execute(
        "INSERT INTO tab_secrets (tab_id, nonce, ciphertext, aad, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (tab_id) DO UPDATE SET nonce = excluded.nonce, ciphertext = excluded.ciphertext, aad = excluded.aad, updated_at = excluded.updated_at",
        params![tab_id, crypto::b64(&nonce), crypto::b64(&ct), String::from_utf8_lossy(&aad(tab_id)), now_ms()],
    )?;
    Ok(())
}

fn decrypt(main: &Connection, s: &Session, tab_id: &str) -> Result<SecretContent> {
    let (nonce, ct): (String, String) = main
        .query_row("SELECT nonce, ciphertext FROM tab_secrets WHERE tab_id = ?1", [tab_id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?
        .ok_or(Error::NotFound(tr!("加密的分頁內容", "Encrypted tab content")))?;
    let plain = crypto::open(key(s)?, &crypto::unb64(&nonce)?, &crypto::unb64(&ct)?, &aad(tab_id))?;
    serde_json::from_slice(&plain).map_err(|e| Error::Invalid(trf!("加密內容格式不正確：{e}", "The encrypted content is malformed: {e}")))
}

/// 把分頁設成鎖定：內容加密存進 tab_secrets，並從主資料庫刪掉明文。一個交易完成。
pub fn protect(main: &Connection, s: &Session, tab_id: &str) -> Result<()> {
    let tx = main.unchecked_transaction()?;
    protect_in(&tx, s, tab_id)?;
    tx.commit()?;
    wipe_journal(main)
}

/// 在呼叫端的交易裡把分頁設成鎖定（匯入時重新加密用）。交易結束後要呼叫 wipe_journal。
pub fn protect_in(tx: &Connection, s: &Session, tab_id: &str) -> Result<()> {
    let tab = tabs::get(tx, tab_id)?;
    if tab.locked {
        return invalid(tr!("這個分頁已經鎖定了", "This tab is already locked"));
    }
    key(s)?;
    persist(tx, tx, s, tab_id)?;
    // 只刪內容，保留分頁列（名稱、順序）與剛寫入的密文
    let secret: (String, String, String, i64) =
        tx.query_row("SELECT nonce, ciphertext, aad, updated_at FROM tab_secrets WHERE tab_id = ?1", [tab_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?;
    let row: (String, i64, String, i64, i64) =
        tx.query_row("SELECT name, position, file_storage, created_at, updated_at FROM tabs WHERE id = ?1", [tab_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))?;
    tabs::purge(tx, tab_id)?;
    tx.execute(
        "INSERT INTO tabs (id, name, position, locked, file_storage, created_at, updated_at) VALUES (?1, ?2, ?3, 1, ?4, ?5, ?6)",
        params![tab_id, row.0, row.1, row.2, row.3, row.4],
    )?;
    tx.execute(
        "INSERT INTO tab_secrets (tab_id, nonce, ciphertext, aad, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![tab_id, secret.0, secret.1, secret.2, secret.3],
    )?;
    Ok(())
}

/// 把 WAL 日誌寫回資料庫並截斷成 0，避免舊的明文頁面留在日誌檔裡。
pub fn wipe_journal(main: &Connection) -> Result<()> {
    main.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))?;
    Ok(())
}

/// 解鎖（暫時檢視）：解密後載入記憶體資料庫。
pub fn load_into(main: &Connection, mem: &Connection, s: &Session, tab_id: &str) -> Result<()> {
    let tab = tabs::get(main, tab_id)?;
    if !tab.locked {
        return invalid(tr!("這個分頁沒有鎖定", "This tab isn't locked"));
    }
    let sc = decrypt(main, s, tab_id)?;
    let tx = mem.unchecked_transaction()?;
    tabs::purge(&tx, tab_id)?;
    tx.execute(
        "INSERT INTO tabs (id, name, position, locked, file_storage, created_at, updated_at) VALUES (?1, ?2, ?3, 1, ?4, ?5, ?6)",
        params![tab.id, tab.name, tab.position, tab.file_storage, tab.created_at, tab.updated_at],
    )?;
    write_content(&tx, tab_id, &sc)?;
    tx.commit()?;
    Ok(())
}

/// 永久解除保護：把明文寫回主資料庫，刪掉密文。內容取自記憶體資料庫（必須已解鎖）。
pub fn unprotect(main: &Connection, mem: &Connection, tab_id: &str) -> Result<()> {
    let sc = read_content(mem, tab_id)?;
    let tx = main.unchecked_transaction()?;
    tx.execute("UPDATE tabs SET locked = 0 WHERE id = ?1", [tab_id])?;
    tx.execute("DELETE FROM tab_secrets WHERE tab_id = ?1", [tab_id])?;
    write_content(&tx, tab_id, &sc)?;
    tx.commit()?;
    tabs::purge(mem, tab_id)
}

// ---- 匯入備份裡的加密分頁（§5.7）----

fn backup_row(crypto: Option<&serde_json::Value>) -> Result<CryptoRow> {
    let v = crypto.ok_or_else(|| Error::Invalid(tr!("備份檔裡沒有金鑰資訊，無法解開加密的分頁", "The backup has no key information, so its encrypted tabs can't be opened").into()))?;
    serde_json::from_value(v.clone()).map_err(|e| Error::Invalid(trf!("備份檔的金鑰資訊格式不正確：{e}", "The backup's key information is malformed: {e}")))
}

/// 用備份當時的密碼解開備份的資料金鑰（錯誤次數和解鎖共用）
pub fn backup_key(s: &mut Session, crypto: Option<&serde_json::Value>, password: &str) -> Result<Key> {
    unwrap_dek(s, &backup_row(crypto)?, password)
}

/// 取代匯入：把備份的金鑰資訊寫進 vault_crypto（密碼還原成備份當時的密碼）
pub fn restore_crypto(tx: &Connection, crypto: Option<&serde_json::Value>) -> Result<()> {
    let r = backup_row(crypto)?;
    let params_json = serde_json::to_string(&r.kdf_params).map_err(|e| Error::Invalid(e.to_string()))?;
    tx.execute(
        "INSERT INTO vault_crypto (id, level, kdf, kdf_params, salt, wrapped_dek, wrap_nonce, created_at, updated_at)
         VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)
         ON CONFLICT (id) DO UPDATE SET level = excluded.level, kdf = excluded.kdf, kdf_params = excluded.kdf_params, salt = excluded.salt,
           wrapped_dek = excluded.wrapped_dek, wrap_nonce = excluded.wrap_nonce, updated_at = excluded.updated_at",
        params![r.level, r.kdf, params_json, r.salt, r.wrapped_dek, r.wrap_nonce, now_ms()],
    )?;
    Ok(())
}

/// 加入、增量匯入：用備份的金鑰把檔案裡的加密分頁解開，內容放回檔案的一般陣列（只在記憶體），
/// 從 tab_secrets 拿掉。回傳解開的分頁 id；寫入知識庫後要用目前的金鑰重新加密（protect_in）。
pub fn open_backup_tabs(f: &mut transfer::ExportFile, k: &Key) -> Result<std::collections::HashSet<String>> {
    let mut opened = std::collections::HashSet::new();
    for sec in std::mem::take(&mut f.tab_secrets) {
        let text = |key: &str| sec.get(key).and_then(|v| v.as_str()).unwrap_or_default().to_string();
        let tab_id = text("tab_id");
        let plain = crypto::open(k, &crypto::unb64(&text("nonce"))?, &crypto::unb64(&text("ciphertext"))?, &aad(&tab_id))
            .map_err(|_| Error::Invalid(tr!("備份裡的加密分頁解不開（檔案可能損壞）", "An encrypted tab in the backup can't be decrypted (the file may be damaged)").into()))?;
        let sc: SecretContent = serde_json::from_slice(&plain).map_err(|e| Error::Invalid(trf!("加密內容格式不正確：{e}", "The encrypted content is malformed: {e}")))?;
        if let Some(t) = f.tabs.iter_mut().find(|t| t.id == tab_id) {
            t.anchor = sc.anchor;
            t.camera = sc.camera;
            t.zones = sc.content.zones;
            t.locked = true;
        }
        f.nodes.extend(sc.content.nodes);
        f.relations.extend(sc.content.relations);
        f.sources.extend(sc.content.sources);
        f.attachments.extend(sc.content.attachments);
        f.citations.extend(sc.citations);
        f.chats.extend(sc.chats.into_iter().filter(|c| c.tab_id == tab_id));
        f.chat_messages.extend(sc.chat_messages);
        opened.insert(tab_id);
    }
    Ok(opened)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::nodes::NewNode;
    use crate::store::{open_in_memory, search};

    fn setup() -> (Connection, Connection, Session, String) {
        let main = open_in_memory().unwrap();
        let mem = open_in_memory().unwrap();
        let t = tabs::ensure_default(&main).unwrap();
        let a = nodes::create(&main, &NewNode { title: "機密甲".into(), body: "不能外洩".into(), ..NewNode::at(&t, 1.0, 2.0) }).unwrap();
        let b = nodes::create(&main, &NewNode::at(&t, 3.0, 4.0)).unwrap();
        relations::create(&main, &a.id, &b.id, "related").unwrap();
        tabs::set_zone(&main, &t, 0, 0, Some("#00e5ff")).unwrap();
        tabs::set_camera(&main, &t, Camera { x: 1.0, y: 2.0, z: 1.5 }).unwrap();
        let ch = chats::create(&main, &t, "機密對話").unwrap();
        chats::append(&main, &ch.id, "user", "對話也不能外洩", None, &[]).unwrap();
        (main, mem, Session::default(), t)
    }

    #[test]
    fn password_rules() {
        assert!(validate(LEVEL_BASIC, "1234").is_ok());
        assert!(validate(LEVEL_BASIC, "123").is_err());
        assert!(validate(LEVEL_BASIC, "123456789").is_err());
        assert!(validate(LEVEL_BASIC, "12ab").is_err());
        assert!(validate(LEVEL_STRONG, "密碼很長很長ab").is_ok());
        assert!(validate(LEVEL_STRONG, "short").is_err());
        assert!(validate(LEVEL_STRONG, &"a".repeat(STRONG_MAX)).is_ok());
        assert!(validate(LEVEL_STRONG, &"a".repeat(STRONG_MAX + 1)).is_err());
        assert!(validate("other", "12345678").is_err());
    }

    #[test]
    fn protect_leaves_no_plaintext_and_unlock_restores_everything() {
        let (main, mem, mut s, t) = setup();
        let before = read_content(&main, &t).unwrap();
        set_password(&main, &mut s, LEVEL_BASIC, "2468").unwrap();
        protect(&main, &s, &t).unwrap();

        // 主資料庫裡沒有任何明文
        let count = |sql: &str| main.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap();
        assert_eq!(count("SELECT COUNT(*) FROM nodes") + count("SELECT COUNT(*) FROM relations") + count("SELECT COUNT(*) FROM tab_zones"), 0);
        assert_eq!(count("SELECT COUNT(*) FROM chats") + count("SELECT COUNT(*) FROM chat_messages"), 0);
        let ct: String = main.query_row("SELECT ciphertext FROM tab_secrets", [], |r| r.get(0)).unwrap();
        assert!(!ct.contains("機密"));
        assert!(search::search(&main, "機密", false).unwrap().is_empty());
        let tab = tabs::get(&main, &t).unwrap();
        assert!(tab.locked);
        assert_eq!(tab.camera, None);

        // 忘掉金鑰後用密碼解鎖，內容完整回到記憶體資料庫
        s.forget_key();
        assert!(load_into(&main, &mem, &s, &t).is_err());
        unlock_key(&main, &mut s, "2468").unwrap();
        load_into(&main, &mem, &s, &t).unwrap();
        let after = read_content(&mem, &t).unwrap();
        assert_eq!(after.content, before.content);
        assert_eq!((after.chats.clone(), after.chat_messages.clone()), (before.chats.clone(), before.chat_messages.clone()));
        assert_eq!(after.chat_messages.len(), 1);
        assert_eq!(after.camera, before.camera);
    }

    #[test]
    fn edits_while_unlocked_are_persisted_encrypted() {
        let (main, mem, mut s, t) = setup();
        set_password(&main, &mut s, LEVEL_STRONG, "correct horse").unwrap();
        protect(&main, &s, &t).unwrap();
        load_into(&main, &mem, &s, &t).unwrap();
        nodes::create(&mem, &NewNode { title: "解鎖後新增".into(), ..NewNode::at(&t, 0.0, 0.0) }).unwrap();
        persist(&main, &mem, &s, &t).unwrap();
        tabs::purge(&mem, &t).unwrap();

        load_into(&main, &mem, &s, &t).unwrap();
        assert_eq!(nodes::list(&mem, &t).unwrap().len(), 3);
        assert_eq!(nodes::list(&main, &t).unwrap().len(), 0);
    }

    #[test]
    fn unprotect_writes_plaintext_back() {
        let (main, mem, mut s, t) = setup();
        set_password(&main, &mut s, LEVEL_BASIC, "1357").unwrap();
        protect(&main, &s, &t).unwrap();
        load_into(&main, &mem, &s, &t).unwrap();
        unprotect(&main, &mem, &t).unwrap();
        assert!(!tabs::get(&main, &t).unwrap().locked);
        assert_eq!(nodes::list(&main, &t).unwrap().len(), 2);
        assert_eq!(tabs::get(&main, &t).unwrap().zones.len(), 1);
        assert_eq!(chats::list(&main, &t).unwrap()[0].count, 1);
        assert!(nodes::list(&mem, &t).unwrap().is_empty());
        assert!(chats::list(&mem, &t).unwrap().is_empty());
        let secrets: i64 = main.query_row("SELECT COUNT(*) FROM tab_secrets", [], |r| r.get(0)).unwrap();
        assert_eq!(secrets, 0);
    }

    #[test]
    fn wrong_password_counts_and_locks_out() {
        let (main, _mem, mut s, _t) = setup();
        set_password(&main, &mut s, LEVEL_BASIC, "1111").unwrap();
        s.forget_key();
        for i in 1..MAX_FAILS {
            let e = unlock_key(&main, &mut s, "0000").unwrap_err().to_string();
            assert!(e.contains(&format!("{i} / {MAX_FAILS}")), "{e}");
        }
        assert!(unlock_key(&main, &mut s, "0000").unwrap_err().to_string().contains("30 秒"));
        // 冷卻中即使密碼正確也要等
        assert!(unlock_key(&main, &mut s, "1111").unwrap_err().to_string().contains("秒後再試"));
        assert!(s.dek.is_none());
    }

    #[test]
    fn confirm_checks_password_even_with_key_in_session() {
        let (main, _mem, mut s, _t) = setup();
        set_password(&main, &mut s, LEVEL_BASIC, "1234").unwrap();
        assert!(s.dek.is_some());
        assert!(confirm(&main, &mut s, "0000").unwrap_err().to_string().contains("1 / 5"));
        confirm(&main, &mut s, "1234").unwrap();
        s.forget_key();
        confirm(&main, &mut s, "1234").unwrap();
        assert!(s.dek.is_some());
    }

    #[test]
    fn change_password_keeps_data_readable() {
        let (main, mem, mut s, t) = setup();
        set_password(&main, &mut s, LEVEL_BASIC, "1234").unwrap();
        protect(&main, &s, &t).unwrap();
        change_password(&main, &mut s, "1234", LEVEL_STRONG, "新的長密碼12345").unwrap();
        s.forget_key();
        assert!(unlock_key(&main, &mut s, "1234").is_err());
        unlock_key(&main, &mut s, "新的長密碼12345").unwrap();
        load_into(&main, &mem, &s, &t).unwrap();
        assert_eq!(nodes::list(&mem, &t).unwrap().len(), 2);
        assert_eq!(level(&main).unwrap().as_deref(), Some(LEVEL_STRONG));
    }

    #[test]
    fn remove_password_requires_no_locked_tabs() {
        let (main, mem, mut s, t) = setup();
        set_password(&main, &mut s, LEVEL_BASIC, "1234").unwrap();
        protect(&main, &s, &t).unwrap();
        assert!(remove_password(&main, &mut s, "1234").is_err());
        load_into(&main, &mem, &s, &t).unwrap();
        unprotect(&main, &mem, &t).unwrap();
        remove_password(&main, &mut s, "1234").unwrap();
        assert!(level(&main).unwrap().is_none());
    }

    // ---- 匯入備份裡的加密分頁（§5.7）----

    use crate::store::transfer::{ExportFile, Mode, Secrets};

    /// 和程式的「匯出」一樣：一般內容＋金鑰資訊＋密文
    fn export_of(main: &Connection) -> ExportFile {
        let mut f = transfer::export_all(main, "test").unwrap();
        f.crypto = crypto_json(main).unwrap();
        f.tab_secrets = transfer::secrets(main).unwrap();
        f
    }

    /// 備份：一個加密分頁（setup 的內容，密碼 2468）＋一個一般分頁
    fn backup() -> (ExportFile, String) {
        let (main, _mem, mut s, t) = setup();
        let open = tabs::create(&main, "一般").unwrap();
        nodes::create(&main, &NewNode { title: "公開".into(), ..NewNode::at(&open.id, 0.0, 0.0) }).unwrap();
        set_password(&main, &mut s, LEVEL_BASIC, "2468").unwrap();
        protect(&main, &s, &t).unwrap();
        (export_of(&main), t)
    }

    /// 目前的知識庫：自己的密碼（長密碼）與自己的加密分頁
    fn current() -> (Connection, Connection, Session, String) {
        let main = open_in_memory().unwrap();
        let mem = open_in_memory().unwrap();
        let mut s = Session::default();
        let t = tabs::create(&main, "目前的機密").unwrap().id;
        nodes::create(&main, &NewNode { title: "目前的".into(), ..NewNode::at(&t, 0.0, 0.0) }).unwrap();
        set_password(&main, &mut s, LEVEL_STRONG, "current-password").unwrap();
        protect(&main, &s, &t).unwrap();
        s.forget_key();
        (main, mem, s, t)
    }

    fn titles(c: &Connection, tab: &str) -> Vec<String> {
        let mut v: Vec<String> = nodes::list(c, tab).unwrap().into_iter().map(|n| n.title).collect();
        v.sort();
        v
    }

    #[test]
    fn replace_restores_ciphertext_and_backup_password() {
        let (f, t) = backup();
        let (main, mem, mut s, _) = current();
        let k = backup_key(&mut s, f.crypto.as_ref(), "2468").unwrap();
        drop(k);
        let restore = |tx: &Connection| restore_crypto(tx, f.crypto.as_ref());
        let rep = transfer::apply_with(&main, &f, Mode::Replace, Secrets::Keep { restore: &restore }).unwrap();
        assert_eq!((rep.tabs, rep.encrypted), (2, 1));
        assert!(rep.skipped.is_empty(), "{:?}", rep.skipped);
        // 密碼還原成備份當時的；原本的密碼不能用了
        assert_eq!(level(&main).unwrap().as_deref(), Some(LEVEL_BASIC));
        assert!(unlock_key(&main, &mut s, "current-password").is_err());
        unlock_key(&main, &mut s, "2468").unwrap();
        assert!(tabs::get(&main, &t).unwrap().locked);
        assert_eq!(nodes::list(&main, &t).unwrap().len(), 0);
        load_into(&main, &mem, &s, &t).unwrap();
        assert_eq!(titles(&mem, &t), ["", "機密甲"]);
        assert_eq!(chats::list(&mem, &t).unwrap()[0].count, 1);
    }

    #[test]
    fn append_reseals_with_current_password() {
        let (mut f, t) = backup();
        let (main, mem, mut s, mine) = current();
        let k = backup_key(&mut s, f.crypto.as_ref(), "2468").unwrap();
        let opened = open_backup_tabs(&mut f, &k).unwrap();
        assert!(opened.contains(&t) && f.tab_secrets.is_empty());
        unlock_key(&main, &mut s, "current-password").unwrap();
        let seal = |tx: &Connection, id: &str| protect_in(tx, &s, id);
        let rep = transfer::apply_with(&main, &f, Mode::Append, Secrets::Reseal { tabs: opened, seal: &seal, restore: None }).unwrap();
        assert_eq!((rep.tabs, rep.encrypted), (2, 1));
        assert!(rep.skipped.is_empty(), "{:?}", rep.skipped);
        // 加入時換了新的 id、維持鎖定，資料表裡沒有明文
        let new = tabs::list(&main).unwrap().into_iter().find(|x| x.locked && x.id != mine).unwrap();
        assert_ne!(new.id, t);
        assert_eq!(nodes::list(&main, &new.id).unwrap().len(), 0);
        assert!(search::search(&main, "機密甲", false).unwrap().is_empty());
        // 用目前的密碼解得開，密碼沒有變
        assert_eq!(level(&main).unwrap().as_deref(), Some(LEVEL_STRONG));
        s.forget_key();
        unlock_key(&main, &mut s, "current-password").unwrap();
        load_into(&main, &mem, &s, &new.id).unwrap();
        assert_eq!(titles(&mem, &new.id), ["", "機密甲"]);
        assert_eq!(relations::list(&mem, &new.id).unwrap().len(), 1);
        assert_eq!(chats::list(&mem, &new.id).unwrap()[0].count, 1);
        // 原本的加密分頁照樣解得開
        load_into(&main, &mem, &s, &mine).unwrap();
        assert_eq!(titles(&mem, &mine), ["目前的"]);
    }

    #[test]
    fn append_without_current_password_adopts_backup_password() {
        let (mut f, _) = backup();
        let main = open_in_memory().unwrap();
        let mem = open_in_memory().unwrap();
        tabs::ensure_default(&main).unwrap();
        let mut s = Session::default();
        let k = backup_key(&mut s, f.crypto.as_ref(), "2468").unwrap();
        let opened = open_backup_tabs(&mut f, &k).unwrap();
        s.use_key(k);
        let crypto = f.crypto.clone();
        let restore = |tx: &Connection| restore_crypto(tx, crypto.as_ref());
        let seal = |tx: &Connection, id: &str| protect_in(tx, &s, id);
        let rep = transfer::apply_with(&main, &f, Mode::Append, Secrets::Reseal { tabs: opened, seal: &seal, restore: Some(&restore) }).unwrap();
        assert_eq!(rep.encrypted, 1);
        let new = tabs::list(&main).unwrap().into_iter().find(|x| x.locked).unwrap();
        s.forget_key();
        unlock_key(&main, &mut s, "2468").unwrap();
        load_into(&main, &mem, &s, &new.id).unwrap();
        assert_eq!(titles(&mem, &new.id), ["", "機密甲"]);
    }

    #[test]
    fn merge_keeps_tab_ids_and_reseals() {
        let (mut f, t) = backup();
        let (main, mem, mut s, _) = current();
        let k = backup_key(&mut s, f.crypto.as_ref(), "2468").unwrap();
        let opened = open_backup_tabs(&mut f, &k).unwrap();
        unlock_key(&main, &mut s, "current-password").unwrap();
        let seal = |tx: &Connection, id: &str| protect_in(tx, &s, id);
        transfer::apply_with(&main, &f, Mode::Merge, Secrets::Reseal { tabs: opened, seal: &seal, restore: None }).unwrap();
        // 增量匯入：分頁保留原本的 id
        assert!(tabs::get(&main, &t).unwrap().locked);
        load_into(&main, &mem, &s, &t).unwrap();
        assert_eq!(titles(&mem, &t), ["", "機密甲"]);
    }

    #[test]
    fn wrong_backup_password_counts_and_skip_reports() {
        let (f, _) = backup();
        let mut s = Session::default();
        assert!(backup_key(&mut s, f.crypto.as_ref(), "0000").unwrap_err().to_string().contains("1 / 5"));
        assert!(backup_key(&mut s, None, "2468").is_err());
        // 沒有密碼時加入：一般分頁照常匯入，加密分頁略過並寫進報告
        let main = open_in_memory().unwrap();
        let rep = transfer::apply(&main, &f, Mode::Append).unwrap();
        assert_eq!((rep.tabs, rep.encrypted, rep.skipped.len()), (1, 0, 1));
        assert!(rep.skipped[0].contains("沒有輸入備份的密碼"));
    }
}

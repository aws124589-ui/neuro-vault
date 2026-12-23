//! API 金鑰存在作業系統的憑證管理（Windows 認證管理員），不寫進任何設定檔（§0-5）。
//! 前端只能設定、刪除、查詢「有沒有」金鑰，拿不到金鑰本身。

use crate::store::{Error, Result};

/// 認證管理員裡的服務名稱（和程式識別碼相同）。
const SERVICE: &str = "io.github.aws124589-ui.neurovault";

fn entry(name: &str) -> Result<keyring::Entry> {
    if name.trim().is_empty() {
        return Err(Error::Invalid(tr!("金鑰名稱不能是空的", "The key name can't be empty").into()));
    }
    keyring::Entry::new(SERVICE, name).map_err(|e| Error::Invalid(trf!("無法使用認證管理員：{e}", "Can't use Credential Manager: {e}")))
}

pub fn set(name: &str, key: &str) -> Result<()> {
    let key = key.trim();
    if key.is_empty() {
        return Err(Error::Invalid(tr!("金鑰不能是空的", "The key can't be empty").into()));
    }
    entry(name)?.set_password(key).map_err(|e| Error::Invalid(trf!("無法儲存金鑰：{e}", "Can't save the key: {e}")))
}

pub fn get(name: &str) -> Result<Option<String>> {
    match entry(name)?.get_password() {
        Ok(k) => Ok(Some(k)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(Error::Invalid(trf!("無法讀取金鑰：{e}", "Can't read the key: {e}"))),
    }
}

pub fn exists(name: &str) -> Result<bool> {
    Ok(get(name)?.is_some())
}

pub fn delete(name: &str) -> Result<()> {
    match entry(name)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(Error::Invalid(trf!("無法刪除金鑰：{e}", "Can't delete the key: {e}"))),
    }
}

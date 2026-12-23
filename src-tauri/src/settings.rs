//! 介面設定檔（settings.json，放在程式設定資料夾）。
//! 設定不是知識：不放進知識庫，也不會被匯出（docs/data-format.md §0-5）。
//! 內容由前端決定並驗證，這裡只負責安全地讀寫。

use std::path::Path;

use serde_json::Value;

use crate::store::{Error, Result};

/// 讀取設定；檔案不存在或壞掉時回傳空物件（使用預設值），不讓程式無法啟動。
pub fn load(path: &Path) -> Value {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| Value::Object(Default::default()))
}

/// 先寫到暫存檔再改名，避免寫到一半當機把設定檔弄壞。
pub fn save(path: &Path, value: &Value) -> Result<()> {
    if !value.is_object() {
        return Err(Error::Invalid(tr!("設定格式不正確", "The settings are malformed").into()));
    }
    let io = |e: std::io::Error| Error::Invalid(trf!("無法儲存設定：{e}", "Can't save the settings: {e}"));
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(io)?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_string_pretty(value).unwrap_or_default()).map_err(io)?;
    std::fs::rename(&tmp, path).map_err(io)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_or_broken_file_gives_empty_object() {
        let dir = std::env::temp_dir().join(format!("nv-settings-{}", crate::store::now_ms()));
        let p = dir.join("settings.json");
        assert_eq!(load(&p), serde_json::json!({}));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(&p, "{ 壞掉").unwrap();
        assert_eq!(load(&p), serde_json::json!({}));
        std::fs::write(&p, "[1,2]").unwrap();
        assert_eq!(load(&p), serde_json::json!({}));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn save_then_load() {
        let dir = std::env::temp_dir().join(format!("nv-settings2-{}", crate::store::now_ms()));
        let p = dir.join("settings.json");
        let v = serde_json::json!({ "light": true, "fx": false });
        save(&p, &v).unwrap();
        assert_eq!(load(&p), v);
        assert!(save(&p, &serde_json::json!("x")).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

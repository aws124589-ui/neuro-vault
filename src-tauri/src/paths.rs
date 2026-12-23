//! 程式資料夾的位置（知識庫、設定、暫存）。
//!
//! 開發版（debug build）可以用環境變數 `NEUROVAULT_TEST_DIR` 把三個資料夾整個換到別處，
//! 端對端測試（scripts/e2e/）用它跑在獨立的資料夾，不碰使用者真正的知識庫。
//! 正式版（release build）不理會這個變數。

use std::path::PathBuf;

use tauri::{Manager, Runtime};

pub const TEST_DIR_ENV: &str = "NEUROVAULT_TEST_DIR";

fn test_dir() -> Option<PathBuf> {
    if !cfg!(debug_assertions) {
        return None;
    }
    std::env::var_os(TEST_DIR_ENV).filter(|v| !v.is_empty()).map(PathBuf::from)
}

/// 程式資料（知識庫 vault/ 在這裡面）
pub fn data<R: Runtime, M: Manager<R>>(m: &M) -> tauri::Result<PathBuf> {
    match test_dir() {
        Some(d) => Ok(d.join("data")),
        None => m.path().app_data_dir(),
    }
}

/// 設定（settings.json、Token 用量）
pub fn config<R: Runtime, M: Manager<R>>(m: &M) -> tauri::Result<PathBuf> {
    match test_dir() {
        Some(d) => Ok(d.join("config")),
        None => m.path().app_config_dir(),
    }
}

/// 暫存（對話搬家解開的 zip）
pub fn cache<R: Runtime, M: Manager<R>>(m: &M) -> tauri::Result<PathBuf> {
    match test_dir() {
        Some(d) => Ok(d.join("cache")),
        None => m.path().app_cache_dir(),
    }
}

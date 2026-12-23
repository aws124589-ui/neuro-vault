//! 錯誤訊息與預設文字的語言。前端啟動時與切換語言時呼叫 set_lang；
//! 程式啟動時先從設定檔讀入，讓第一次建立的資料（例如預設分頁名稱）也跟著語言。
use std::sync::atomic::{AtomicBool, Ordering};

/// 設定檔裡沒有語言時用的語言（和前端 src/i18n/index.ts 的 DEFAULT_LANG 一致）
pub const DEFAULT_LANG: &str = "en";

static EN: AtomicBool = AtomicBool::new(false);

fn lang_is_en(lang: &str) -> bool {
    lang == "en"
}

pub fn set_lang(lang: &str) {
    EN.store(lang_is_en(lang), Ordering::Relaxed);
}

pub fn is_en() -> bool {
    EN.load(Ordering::Relaxed)
}

/// 依目前語言選擇文字：tr!("中文", "English")
#[macro_export]
macro_rules! tr {
    ($zh:expr, $en:expr) => {
        if $crate::i18n::is_en() { $en } else { $zh }
    };
}

/// 依目前語言選擇格式字串：trf!("找不到{x}", "{x} not found", ...)；可以直接引用變數（{e}）
#[macro_export]
macro_rules! trf {
    ($zh:literal, $en:literal $(, $arg:expr)* $(,)?) => {
        if $crate::i18n::is_en() { format!($en $(, $arg)*) } else { format!($zh $(, $arg)*) }
    };
}

#[cfg(test)]
mod tests {
    // 不切換全域語言（其他測試同時在檢查中文訊息）
    #[test]
    fn formats_with_captured_variables() {
        let e = "x";
        let n = 3;
        assert!(super::lang_is_en("en") && !super::lang_is_en("zh-TW"));
        assert_eq!(trf!("錯誤：{e} {}", "Error: {e} {}", n), "錯誤：x 3");
        assert_eq!(tr!("中", "en"), "中");
    }
}

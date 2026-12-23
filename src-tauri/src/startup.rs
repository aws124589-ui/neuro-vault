//! 啟動失敗時給使用者看得到的訊息。
//!
//! release 版沒有主控台（windows_subsystem = "windows"）而且 panic 直接結束程式，
//! 以前啟動失敗（例如電腦沒有 WebView2）時雙擊後什麼都沒發生。現在：
//! - 開視窗前先確認有 WebView2，沒有就跳 Windows 訊息框說明怎麼安裝，可以直接打開下載頁
//! - 其他啟動錯誤與 panic 也用訊息框顯示
//!
//! 這時候還沒讀設定（不知道介面語言），訊息一律中英並列。

/// Microsoft 官方的 WebView2 Evergreen Bootstrapper 下載連結
const WEBVIEW2_URL: &str = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";

/// 確認電腦上有 WebView2；沒有時顯示說明並回傳 false（呼叫端應該結束程式）
#[cfg(windows)]
pub fn webview2_ready() -> bool {
    use webview2_com::Microsoft::Web::WebView2::Win32::GetAvailableCoreWebView2BrowserVersionString;
    use windows::core::{PCWSTR, PWSTR};

    let mut ver = PWSTR::null();
    // SAFETY：照 WebView2 文件呼叫；回傳的字串由 CoTaskMemAlloc 配置，用完以 CoTaskMemFree 釋放
    let ok = unsafe { GetAvailableCoreWebView2BrowserVersionString(PCWSTR::null(), &mut ver) }.is_ok() && !ver.is_null();
    if !ver.is_null() {
        unsafe { windows::Win32::System::Com::CoTaskMemFree(Some(ver.0 as *const _)) };
    }
    if !ok {
        let msg = format!(
            "這台電腦沒有 Microsoft Edge WebView2 執行環境，程式無法啟動。\n\
             請安裝 WebView2（免費，Windows 11 與更新過的 Windows 10 通常已內建）後再開啟。\n\n\
             Microsoft Edge WebView2 Runtime was not found, so the app can't start.\n\
             Please install WebView2 (free) and open the app again.\n\n\
             {WEBVIEW2_URL}\n\n\
             要現在打開下載頁嗎？ / Open the download page now?"
        );
        if ask_yes_no("NEURO//VAULT", &msg) {
            open_url(WEBVIEW2_URL);
        }
    }
    ok
}

#[cfg(not(windows))]
pub fn webview2_ready() -> bool {
    true
}

/// 啟動錯誤：顯示訊息框
pub fn fatal(detail: &str) {
    let msg = format!("程式無法啟動。 / The app couldn't start.\n\n{detail}");
    show_error("NEURO//VAULT", &msg);
}

/// panic 時也顯示訊息框（之後照 panic = "abort" 結束）
pub fn install_panic_hook() {
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        default(info);
        show_error("NEURO//VAULT", &format!("程式發生錯誤，必須結束。 / The app hit an error and must close.\n\n{info}"));
    }));
}

#[cfg(windows)]
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(windows)]
fn show_error(title: &str, msg: &str) {
    use windows::core::PCWSTR;
    use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
    let (t, m) = (wide(title), wide(msg));
    unsafe { MessageBoxW(None, PCWSTR(m.as_ptr()), PCWSTR(t.as_ptr()), MB_OK | MB_ICONERROR) };
}

#[cfg(windows)]
fn ask_yes_no(title: &str, msg: &str) -> bool {
    use windows::core::PCWSTR;
    use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, IDYES, MB_ICONERROR, MB_YESNO};
    let (t, m) = (wide(title), wide(msg));
    unsafe { MessageBoxW(None, PCWSTR(m.as_ptr()), PCWSTR(t.as_ptr()), MB_YESNO | MB_ICONERROR) == IDYES }
}

/// 用預設瀏覽器打開網址（這時候 Tauri 還沒啟動，不能用 opener 外掛）
#[cfg(windows)]
fn open_url(url: &str) {
    let _ = std::process::Command::new("explorer.exe").arg(url).spawn();
}

#[cfg(not(windows))]
fn show_error(_title: &str, msg: &str) {
    eprintln!("{msg}");
}

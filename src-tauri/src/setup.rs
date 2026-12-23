//! AI 安裝引導用的偵測與輔助：顯示卡記憶體、Ollama 有沒有裝、建立模型的純文字版。
//! 只讀狀態或照使用者按的按鈕做事；下載模型走 kb_commands::kb_pull_model（白名單）。

use serde::Serialize;

use crate::ai::{self, AiConfig};
use crate::store::{Error, Result};

#[derive(Debug, Clone, Serialize)]
pub struct Gpu {
    pub name: String,
    /// 專用顯示記憶體（位元組）；內建顯示晶片通常很小或是 0
    pub vram: u64,
}

#[derive(Debug, Default, Serialize)]
pub struct Probe {
    pub gpus: Vec<Gpu>,
    /// 找得到 Ollama 的程式（不一定正在執行）
    pub ollama_installed: bool,
}

/// 偵測顯示卡與 Ollama 的安裝狀態（只讀）
#[tauri::command]
pub fn setup_probe() -> Probe {
    Probe { gpus: gpus(), ollama_installed: ollama_exe().is_some() }
}

#[cfg(windows)]
fn gpus() -> Vec<Gpu> {
    use windows::Win32::Graphics::Dxgi::{CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE};
    let mut out = Vec::new();
    // SAFETY：照 DXGI 文件列舉顯示卡；只讀取描述，不建立任何裝置
    unsafe {
        let Ok(f) = CreateDXGIFactory1::<IDXGIFactory1>() else { return out };
        let mut i = 0;
        while let Ok(a) = f.EnumAdapters1(i) {
            i += 1;
            let Ok(d) = a.GetDesc1() else { continue };
            // 「Microsoft Basic Render Driver」這種軟體轉譯器不算
            if d.Flags & (DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32) != 0 {
                continue;
            }
            let end = d.Description.iter().position(|&c| c == 0).unwrap_or(d.Description.len());
            out.push(Gpu { name: String::from_utf16_lossy(&d.Description[..end]).trim().to_string(), vram: d.DedicatedVideoMemory as u64 });
        }
    }
    out
}

#[cfg(not(windows))]
fn gpus() -> Vec<Gpu> {
    Vec::new()
}

/// Ollama 的命令列程式：PATH 裡的 ollama，或預設的安裝位置
fn ollama_exe() -> Option<std::path::PathBuf> {
    let local = std::env::var_os("LOCALAPPDATA").map(|d| std::path::PathBuf::from(d).join("Programs").join("Ollama").join("ollama.exe"));
    if let Some(p) = local.filter(|p| p.is_file()) {
        return Some(p);
    }
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path).map(|d| d.join(if cfg!(windows) { "ollama.exe" } else { "ollama" })).find(|p| p.is_file())
}

/// 純文字版的名稱：qwen3.5:9b → qwen3.5:9b-text
pub fn text_name(model: &str) -> String {
    if model.contains(':') { format!("{model}-text") } else { format!("{model}:text") }
}

/// 把 Modelfile 裡看圖的部分拿掉：第一個 FROM 是模型本體，之後指向檔案的 FROM 是看圖的投影層（mmproj）
pub fn strip_projector(modelfile: &str) -> String {
    let mut seen = false;
    modelfile
        .lines()
        .filter(|l| {
            if !l.starts_with("FROM ") {
                return true;
            }
            let keep = !seen;
            seen = true;
            keep
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// 用同一個模型檔建立不含看圖功能的版本（Ollama 載入時會一起載入看圖的部分，多佔約 1 GB 顯示卡記憶體）。
/// 共用原本的檔案，不多佔硬碟。回傳新模型的名稱。
#[tauri::command]
pub async fn ai_text_variant(cfg: AiConfig) -> Result<String> {
    let show = ai::show(&cfg).await?;
    if show["projector_info"].is_null() {
        return Err(Error::Invalid(tr!("這個模型沒有看圖的部分，不需要純文字版", "This model has no image part; it doesn't need a text-only version").into()));
    }
    let mf = strip_projector(show["modelfile"].as_str().unwrap_or_default());
    let exe = ollama_exe().ok_or_else(|| Error::Invalid(tr!("找不到 Ollama 的程式", "Can't find the Ollama program").into()))?;
    let name = text_name(&cfg.model);
    let file = std::env::temp_dir().join(format!("neurovault-{}.Modelfile", std::process::id()));
    std::fs::write(&file, mf).map_err(|e| Error::Invalid(trf!("無法寫入暫存檔：{e}", "Can't write a temporary file: {e}")))?;
    let mut cmd = tokio::process::Command::new(exe);
    cmd.args(["create", &name, "-f"]).arg(&file);
    #[cfg(windows)]
    {
        // 不跳出命令列視窗
        cmd.creation_flags(0x0800_0000);
    }
    let out = cmd.output().await;
    let _ = std::fs::remove_file(&file);
    let out = out.map_err(|e| Error::Invalid(trf!("無法執行 Ollama：{e}", "Can't run Ollama: {e}")))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(Error::Invalid(trf!("建立純文字版失敗：{}", "Couldn't create the text-only version: {}", err.trim().chars().take(200).collect::<String>())));
    }
    Ok(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_only_the_projector() {
        let mf = "# comment\nFROM C:\\b\\sha256-model\nFROM C:\\b\\sha256-proj\nTEMPLATE {{ .Prompt }}\nRENDERER qwen3.5\nPARAMETER top_k 20";
        assert_eq!(strip_projector(mf), "# comment\nFROM C:\\b\\sha256-model\nTEMPLATE {{ .Prompt }}\nRENDERER qwen3.5\nPARAMETER top_k 20");
    }

    #[test]
    fn names_the_text_version() {
        assert_eq!(text_name("qwen3.5:9b"), "qwen3.5:9b-text");
        assert_eq!(text_name("gemma3"), "gemma3:text");
    }
}

//! AI 用量統計（usage.json，放在程式設定資料夾）：每天、每個模型、每個功能的呼叫次數與 token 數。
//! 只是本機的參考數字，不屬於知識庫（不加密、不進備份）。
//!
//! 格式：`{ "days": { "2026-10-02": { "<模型>": { "local": true, "src": "ollama", "f": { "<功能>": [次數, 輸入, 輸出, 估計的次數] } } } } }`
//! src 是來源（2026-10-03 新增），依設定頁的哪一區送出（2026-10-09 起；之前依位址，本機的 OpenAI 相容服務都記成 `local:`）：
//! `ollama`（本機的 Ollama；其他主機是 `ollama:<主機:埠>`）、`local:<主機:埠>`（LM Studio 那一區）、
//! `online:<主機>`（線上服務那一區；位址是本機時記 `online:<主機:埠>`，例如 Strata 這類本機推論引擎）。
//! 同一個模型名稱從不同來源呼叫時，第二個來源的鍵改成 `<模型>#<來源>`，並用 "model" 欄位記模型名稱。

use std::path::Path;
use std::sync::Mutex;

use serde_json::{json, Value};

use crate::ai::{AiConfig, Usage};
use crate::store::Result;

/// 最多保留幾天
const KEEP_DAYS: usize = 400;

/// 同時有好幾個 AI 請求結束時，依序寫檔
static LOCK: Mutex<()> = Mutex::new(());

/// 服務沒有回報 token 數時的估計：中日韓文字一字約一個 token，其他約四個字元一個
pub fn estimate(text: &str) -> u64 {
    let (mut cjk, mut other) = (0u64, 0u64);
    for c in text.chars() {
        if c as u32 >= 0x2E80 {
            cjk += 1;
        } else if !c.is_whitespace() {
            other += 1;
        }
    }
    cjk + other.div_ceil(4)
}

/// 位址的主機名稱與「主機:埠」
fn host_of(cfg: &AiConfig) -> (String, String) {
    let u = cfg.base_url.trim().to_lowercase();
    let rest = u.split_once("://").map_or(u.as_str(), |x| x.1);
    let authority = rest.split('/').next().unwrap_or("").to_string();
    let host = match authority.strip_prefix('[') {
        Some(r) => r.split(']').next().unwrap_or("").to_string(),
        None => authority.split(':').next().unwrap_or("").to_string(),
    };
    (host, authority)
}

/// 本機服務（不花錢）：位址是 localhost 或 127.0.0.1
pub fn is_local(cfg: &AiConfig) -> bool {
    matches!(host_of(cfg).0.as_str(), "localhost" | "127.0.0.1" | "::1" | "0.0.0.0")
}

/// 用量的來源：依設定頁的哪一區送出（Ollama／LM Studio／線上服務），不依位址
/// （本機的推論引擎也可以設在線上服務那一區，例如 Strata）。線上服務那一區沒有金鑰名稱以外的標記，key_name 有值就是它。
pub fn source_of(cfg: &AiConfig) -> String {
    let (host, authority) = host_of(cfg);
    if cfg.provider == crate::ai::Provider::Ollama {
        return if is_local(cfg) { "ollama".into() } else { format!("ollama:{authority}") };
    }
    match (cfg.key_name.is_some(), is_local(cfg)) {
        (false, _) => format!("local:{authority}"),
        (true, true) => format!("online:{authority}"),
        (true, false) => format!("online:{host}"),
    }
}

/// 記下一次成功的呼叫。usage 是 None 時改用字數估計（estimated 記一次）。
pub fn record(path: &Path, day: &str, cfg: &AiConfig, feature: &str, usage: Option<Usage>, prompt_text: impl FnOnce() -> String, reply: &str) -> Result<()> {
    let (u, est) = match usage {
        Some(u) => (u, 0),
        None => (Usage { prompt: estimate(&prompt_text()), completion: estimate(reply) }, 1),
    };
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut v = crate::settings::load(path);
    if !v["days"].is_object() {
        v = json!({ "days": {} });
    }
    let days = v["days"].as_object_mut().expect("days");
    let model = match cfg.model.trim() {
        "" => "?",
        m => m,
    };
    let src = source_of(cfg);
    let m = days.entry(day.to_string()).or_insert_with(|| json!({})).as_object_mut().map(|d| {
        // 同名模型、不同來源：分開記（舊紀錄沒有 src，當成同一個來源）
        let same = |v: &Value| v["src"].as_str().is_none_or(|s| s == src);
        let key = if d.get(model).is_none_or(same) { model.to_string() } else { format!("{model}#{src}") };
        let e = d.entry(key).or_insert_with(|| json!({ "local": is_local(cfg), "src": src, "model": model, "f": {} }));
        if e["src"].is_null() {
            e["src"] = json!(src);
        }
        e
    });
    if let Some(m) = m {
        let cur = m["f"][feature].as_array().cloned().unwrap_or_default();
        let n = |i: usize| cur.get(i).and_then(Value::as_u64).unwrap_or(0);
        m["f"][feature] = json!([n(0) + 1, n(1) + u.prompt, n(2) + u.completion, n(3) + est]);
    }
    if days.len() > KEEP_DAYS {
        let mut keys: Vec<String> = days.keys().cloned().collect();
        keys.sort();
        for k in &keys[..keys.len() - KEEP_DAYS] {
            days.remove(k);
        }
    }
    crate::settings::save(path, &v)
}

pub fn load(path: &Path) -> Value {
    let v = crate::settings::load(path);
    if v["days"].is_object() {
        v
    } else {
        json!({ "days": {} })
    }
}

pub fn clear(path: &Path) -> Result<()> {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    crate::settings::save(path, &json!({ "days": {} }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::Provider;

    fn cfg(provider: Provider, url: &str) -> AiConfig {
        AiConfig { provider, base_url: url.into(), model: "m1".into(), ctx: None, key_name: None }
    }

    /// 線上服務那一區（有金鑰名稱）
    fn online(url: &str) -> AiConfig {
        AiConfig { key_name: Some("api-key:online".into()), ..cfg(Provider::Openai, url) }
    }

    #[test]
    fn estimates_cjk_and_latin() {
        assert_eq!(estimate("睡眠癱瘓"), 4);
        assert_eq!(estimate("hello world"), 3);
        assert_eq!(estimate(""), 0);
    }

    #[test]
    fn local_hosts() {
        assert!(is_local(&cfg(Provider::Ollama, "http://localhost:11434")));
        assert!(is_local(&cfg(Provider::Openai, "http://127.0.0.1:1234/v1")));
        assert!(!is_local(&cfg(Provider::Openai, "https://api.openai.com/v1")));
    }

    #[test]
    fn sources() {
        assert_eq!(source_of(&cfg(Provider::Ollama, "http://localhost:11434")), "ollama");
        assert_eq!(source_of(&cfg(Provider::Openai, "http://127.0.0.1:1234/v1")), "local:127.0.0.1:1234");
        assert_eq!(source_of(&online("https://API.openai.com/v1")), "online:api.openai.com");
        assert_eq!(source_of(&cfg(Provider::Ollama, "https://ollama.example.com")), "ollama:ollama.example.com");
        // 依設定頁的哪一區，不依位址：線上服務那一區填本機位址（Strata）、LM Studio 那一區換了埠或在別台電腦
        assert_eq!(source_of(&online("http://127.0.0.1:8080/v1")), "online:127.0.0.1:8080");
        assert_eq!(source_of(&cfg(Provider::Openai, "http://localhost:5678/v1")), "local:localhost:5678");
        assert_eq!(source_of(&cfg(Provider::Openai, "http://192.168.1.5:1234/v1")), "local:192.168.1.5:1234");
    }

    #[test]
    fn same_model_from_two_sources() {
        let dir = std::env::temp_dir().join(format!("nv-usage-{}", uuid::Uuid::new_v4()));
        let p = dir.join("usage.json");
        record(&p, "2026-10-03", &cfg(Provider::Ollama, "http://localhost:11434"), "chat", Some(Usage { prompt: 1, completion: 1 }), String::new, "").unwrap();
        record(&p, "2026-10-03", &online("https://api.x.com/v1"), "chat", Some(Usage { prompt: 2, completion: 2 }), String::new, "").unwrap();
        let v = load(&p);
        assert_eq!(v["days"]["2026-10-03"]["m1"]["src"], json!("ollama"));
        assert_eq!(v["days"]["2026-10-03"]["m1#online:api.x.com"]["model"], json!("m1"));
        assert_eq!(v["days"]["2026-10-03"]["m1#online:api.x.com"]["f"]["chat"], json!([1, 2, 2, 0]));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn records_and_sums() {
        let dir = std::env::temp_dir().join(format!("nv-usage-{}", uuid::Uuid::new_v4()));
        let p = dir.join("usage.json");
        let c = cfg(Provider::Ollama, "http://localhost:11434");
        record(&p, "2026-10-02", &c, "chat", Some(Usage { prompt: 100, completion: 20 }), String::new, "").unwrap();
        record(&p, "2026-10-02", &c, "chat", None, || "你好".into(), "嗨").unwrap();
        record(&p, "2026-10-03", &c, "doc", Some(Usage { prompt: 5, completion: 1 }), String::new, "").unwrap();
        let v = load(&p);
        assert_eq!(v["days"]["2026-10-02"]["m1"]["f"]["chat"], json!([2, 102, 21, 1]));
        assert_eq!(v["days"]["2026-10-02"]["m1"]["local"], json!(true));
        assert_eq!(v["days"]["2026-10-03"]["m1"]["f"]["doc"], json!([1, 5, 1, 0]));
        clear(&p).unwrap();
        assert_eq!(load(&p), json!({ "days": {} }));
        let _ = std::fs::remove_dir_all(dir);
    }
}

//! AI 模組：整個程式唯一會呼叫 AI 服務的地方（開發原則 2）。
//!
//! - Ollama：使用原生 API（/api/chat），可以設定上下文長度、關閉思考模式、要求輸出 JSON。
//! - LM Studio 與線上服務：使用 OpenAI 相容 API（/chat/completions）。
//! - API 金鑰只在這裡從 Windows 認證管理員讀出，不會傳給前端。
//! - 嵌入向量（個人知識庫）：Ollama 用 /api/embed，其他用 OpenAI 相容的 /embeddings。

pub mod keys;

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::store::{Error, Result};

/// 單次呼叫的逾時（文件分析的一段可能要跑很久）。
const TIMEOUT: Duration = Duration::from_secs(240);

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Ollama,
    /// OpenAI 相容 API（LM Studio、OpenAI、其他相容服務）
    Openai,
}

/// 要用哪個服務、哪個模型。由前端依設定傳入（不含金鑰）。
#[derive(Debug, Clone, Deserialize)]
pub struct AiConfig {
    pub provider: Provider,
    pub base_url: String,
    pub model: String,
    /// Ollama 的上下文長度（num_ctx）
    #[serde(default)]
    pub ctx: Option<u32>,
    /// 認證管理員裡的金鑰名稱；None 表示不需要金鑰（本地服務）
    #[serde(default)]
    pub key_name: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
    /// 圖片（base64 的 JPEG／PNG，不含 data: 前綴），需要支援視覺的模型
    #[serde(default)]
    pub images: Vec<String>,
}

/// 送給模型的參數。temperature 一定有；其他沒給（None）就不送，用服務自己的預設。
/// 前端只會送出目前服務支援的參數（線上 OpenAI 相容服務沒有 top_k、repeat_penalty）。
#[derive(Debug, Clone, Default, Deserialize)]
pub struct ChatOptions {
    #[serde(default = "default_temperature")]
    pub temperature: f32,
    /// 要求模型只輸出 JSON
    #[serde(default)]
    pub json: bool,
    #[serde(default)]
    pub top_p: Option<f32>,
    #[serde(default)]
    pub top_k: Option<u32>,
    #[serde(default)]
    pub repeat_penalty: Option<f32>,
    /// 思考模式；None = 程式預設（Ollama 關閉思考）
    #[serde(default)]
    pub think: Option<bool>,
    /// 思考深度：low／medium／high
    #[serde(default)]
    pub think_level: Option<String>,
    /// 用量統計用：哪個功能（chat、doc…），以及使用者那邊的日期（YYYY-MM-DD）
    #[serde(default)]
    pub feature: Option<String>,
    #[serde(default)]
    pub day: Option<String>,
    /// 要每個字的前幾名候選與機率（演化資料的「猶豫處分岔」實驗）；None = 不要
    #[serde(default)]
    pub top_logprobs: Option<u8>,
}

/// 這次呼叫用了多少 token（服務有回報時）
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Usage {
    pub prompt: u64,
    pub completion: u64,
}

/// 從回覆（或串流最後一段）取出 token 數。Ollama：prompt_eval_count／eval_count；OpenAI 相容：usage。
pub fn usage_of(provider: &Provider, v: &Value) -> Option<Usage> {
    let (p, c) = match provider {
        Provider::Ollama => (&v["prompt_eval_count"], &v["eval_count"]),
        Provider::Openai => (&v["usage"]["prompt_tokens"], &v["usage"]["completion_tokens"]),
    };
    if p.is_null() && c.is_null() {
        return None;
    }
    Some(Usage { prompt: p.as_u64().unwrap_or(0), completion: c.as_u64().unwrap_or(0) })
}

impl ChatOptions {
    /// 合法的思考深度（其他值忽略）
    fn level(&self) -> Option<&str> {
        self.think_level.as_deref().filter(|l| matches!(*l, "low" | "medium" | "high"))
    }

    /// Ollama 的 think 欄位：關閉 → false；有深度 → 深度字串；開啟 → true；沒設定 → 程式預設（關閉，速度快很多）
    fn ollama_think(&self) -> Value {
        match (self.think, self.level()) {
            (Some(false), _) => json!(false),
            (_, Some(l)) => json!(l),
            (Some(true), None) => json!(true),
            (None, None) => json!(false),
        }
    }
}

fn default_temperature() -> f32 {
    0.2
}

fn base(cfg: &AiConfig) -> String {
    cfg.base_url.trim().trim_end_matches('/').to_string()
}

fn client() -> Result<reqwest::Client> {
    reqwest::Client::builder().timeout(TIMEOUT).build().map_err(|e| Error::Invalid(trf!("無法建立連線：{e}", "Can't create the connection: {e}")))
}

/// 串流用：不限制總時間（長的回答本機模型可能要好幾分鐘），而是 TIMEOUT 這麼久都沒收到任何資料才算逾時。
fn stream_client() -> Result<reqwest::Client> {
    reqwest::Client::builder().read_timeout(TIMEOUT).build().map_err(|e| Error::Invalid(trf!("無法建立連線：{e}", "Can't create the connection: {e}")))
}

fn api_key(cfg: &AiConfig) -> Result<Option<String>> {
    match &cfg.key_name {
        Some(name) => keys::get(name),
        None => Ok(None),
    }
}

/// 把連線錯誤翻成使用者看得懂的訊息。
fn net_err(cfg: &AiConfig, e: reqwest::Error) -> Error {
    if e.is_timeout() {
        Error::Invalid(trf!(
            "AI 超過 {} 分鐘沒有回應，已逾時：通常是模型太大、內容太長，或服務卡住了。可以換小一點的模型、縮短內容，或重新啟動 AI 服務再試",
            "The AI didn't respond for {} minutes and timed out: usually the model is too large, the content too long, or the service is stuck. Try a smaller model, shorter content, or restart the AI service",
            TIMEOUT.as_secs() / 60
        ))
    } else if e.is_connect() {
        Error::Invalid(trf!("無法連線到 {}：請確認 AI 服務已經啟動", "Can't connect to {}: make sure the AI service is running", base(cfg)))
    } else {
        Error::Invalid(trf!("連線錯誤：{e}", "Connection error: {e}"))
    }
}

/// 把服務回傳的錯誤翻成使用者看得懂的訊息。
fn http_err(cfg: &AiConfig, status: u16, body: &str) -> Error {
    let low = body.to_lowercase();
    // 模型名稱不對：Ollama 說 not found／pull；OpenAI 相容服務多半在訊息裡提到傳過去的模型名稱（DeepSeek 是 HTTP 400）
    let model = cfg.model.trim().to_lowercase();
    let bad_model = low.contains("pull")
        || low.contains("model_not_found")
        || (low.contains("model") && (low.contains("not found") || low.contains("does not exist") || low.contains("not exist")))
        || (model.chars().count() >= 3 && low.contains(&model) && (status == 400 || status == 404));
    let msg = if status == 401 || status == 403 {
        tr!("API 金鑰錯誤或沒有權限，請到 AI 設定檢查金鑰", "The API key is wrong or lacks permission. Check it in the AI settings.").to_string()
    } else if bad_model {
        trf!("找不到模型「{}」，請到 AI 設定重新選擇", "Model “{}” not found. Choose another in the AI settings.", cfg.model)
    } else if status == 404 {
        // 沒提到模型的 404：多半是位址的路徑不對
        trf!(
            "找不到 AI 服務的這個位址（HTTP 404）：請到 AI 設定檢查位址「{}」，OpenAI 相容的服務通常以 /v1 結尾",
            "This AI service address wasn't found (HTTP 404). Check the address “{}” in the AI settings; OpenAI-compatible services usually end in /v1.",
            base(cfg)
        )
    } else if status == 402 {
        tr!("AI 服務的帳戶餘額不足或需要付費方案，請到服務的網站儲值或確認方案", "The AI service account is out of balance or needs a paid plan. Top up or check your plan on the service's website.").to_string()
    } else if low.contains("memory") || low.contains("cuda") || low.contains("out of") {
        tr!("記憶體不足，無法執行這個模型：請改用較小的模型或調低上下文長度", "Not enough memory to run this model. Use a smaller model or a shorter context length.").to_string()
    } else if status == 429 {
        tr!("請求太頻繁或額度用完，請稍後再試", "Too many requests or quota used up. Try again later.").to_string()
    } else {
        trf!("AI 服務回傳錯誤（HTTP {status}）：{}", "The AI service returned an error (HTTP {status}): {}", body.chars().take(160).collect::<String>())
    };
    Error::Invalid(msg)
}

// ---- 模型清單 ----

pub async fn list_models(cfg: &AiConfig) -> Result<Vec<String>> {
    let c = client()?;
    let (url, key) = match cfg.provider {
        Provider::Ollama => (format!("{}/api/tags", base(cfg)), None),
        Provider::Openai => (format!("{}/models", base(cfg)), api_key(cfg)?),
    };
    let mut req = c.get(url);
    if let Some(k) = key {
        req = req.bearer_auth(k);
    }
    let res = req.send().await.map_err(|e| net_err(cfg, e))?;
    let status = res.status().as_u16();
    let text = res.text().await.map_err(|e| net_err(cfg, e))?;
    if status >= 400 {
        return Err(http_err(cfg, status, &text));
    }
    let v: Value = serde_json::from_str(&text).map_err(|_| Error::Invalid(tr!("AI 服務回傳的模型清單格式不正確", "The AI service returned a malformed model list").into()))?;
    let mut names: Vec<String> = match cfg.provider {
        Provider::Ollama => v["models"].as_array().into_iter().flatten().filter_map(|m| m["name"].as_str().map(String::from)).collect(),
        Provider::Openai => v["data"].as_array().into_iter().flatten().filter_map(|m| m["id"].as_str().map(String::from)).collect(),
    };
    names.sort();
    Ok(names)
}

/// Ollama 的 /api/show（模型的 Modelfile、能力、有沒有看圖的投影層）
pub async fn show(cfg: &AiConfig) -> Result<Value> {
    let res = client()?.post(format!("{}/api/show", base(cfg))).json(&json!({ "model": cfg.model })).send().await.map_err(|e| net_err(cfg, e))?;
    let status = res.status().as_u16();
    let text = res.text().await.map_err(|e| net_err(cfg, e))?;
    if status >= 400 {
        return Err(http_err(cfg, status, &text));
    }
    serde_json::from_str(&text).map_err(|_| Error::Invalid(tr!("AI 回覆格式不正確", "The AI reply is malformed").into()))
}

/// 模型是否支援圖片。Ollama 看 /api/show 的 capabilities；LM Studio 看 /api/v1/models 的 capabilities.vision；其他服務無法得知時用名稱判斷。
pub async fn has_vision(cfg: &AiConfig) -> Result<bool> {
    if cfg.provider == Provider::Openai {
        if let Some(v) = server_info(cfg).await.vision {
            return Ok(v);
        }
    }
    if cfg.provider == Provider::Ollama {
        if let Ok(res) = client()?.post(format!("{}/api/show", base(cfg))).json(&json!({ "model": cfg.model })).send().await {
            if let Ok(v) = res.json::<Value>().await {
                if let Some(caps) = v["capabilities"].as_array() {
                    return Ok(caps.iter().any(|c| c == "vision"));
                }
            }
        }
    }
    let m = cfg.model.to_lowercase();
    Ok(["vision", "-vl", ":vl", "vl:", "llava", "gemma3", "minicpm-v", "moondream", "gpt-4o", "gpt-4.1", "gpt-5", "claude"].iter().any(|k| m.contains(k)))
}

/// 服務那邊的狀態（設定頁提醒用；讀不到的欄位是 None）。只讀取，不會載入或改變模型。
/// Ollama：模型架構（/api/show），有些架構 Ollama 只能一次處理一個；
/// LM Studio：模型目前載入的上下文與平行數（/api/v1/models），這兩個是載入時決定的，app 送請求時改不了。
#[derive(Debug, Default, Serialize, PartialEq)]
pub struct ServerInfo {
    pub arch: Option<String>,
    /// LM Studio：Some(true) 已載入、Some(false) 有這個模型但還沒載入
    pub loaded: Option<bool>,
    pub ctx: Option<u64>,
    pub parallel: Option<u64>,
    /// LM Studio：模型支不支援圖片（capabilities.vision）；其他服務是 None
    pub vision: Option<bool>,
    /// Ollama：模型帶看圖的投影層（載入時一起佔顯示卡記憶體，約 1 GB）
    pub projector: Option<bool>,
}

pub async fn server_info(cfg: &AiConfig) -> ServerInfo {
    let Ok(c) = client() else { return ServerInfo::default() };
    match cfg.provider {
        Provider::Ollama => {
            let v = async { c.post(format!("{}/api/show", base(cfg))).json(&json!({ "model": cfg.model })).send().await.ok()?.json::<Value>().await.ok() }.await;
            ServerInfo {
                arch: v.as_ref().and_then(|v| v["model_info"]["general.architecture"].as_str()).map(String::from),
                projector: v.as_ref().map(|v| !v["projector_info"].is_null()),
                ..Default::default()
            }
        }
        Provider::Openai => {
            // LM Studio 自己的介面在根目錄（OpenAI 相容介面在 /v1 底下）
            let b = base(cfg);
            let root = b.strip_suffix("/v1").unwrap_or(&b);
            let v = async { c.get(format!("{root}/api/v1/models")).send().await.ok()?.json::<Value>().await.ok() }.await;
            v.map(|v| lmstudio_info(&v, &cfg.model)).unwrap_or_default()
        }
    }
}

/// 從 LM Studio 的 /api/v1/models 找這個模型：名稱可以是模型的 key，也可以是載入時取的識別名（lms load --identifier）
pub fn lmstudio_info(v: &Value, model: &str) -> ServerInfo {
    for m in v["models"].as_array().into_iter().flatten() {
        let insts = m["loaded_instances"].as_array().map(Vec::as_slice).unwrap_or_default();
        let hit = insts.iter().find(|i| i["id"].as_str() == Some(model));
        if hit.is_none() && m["key"].as_str() != Some(model) {
            continue;
        }
        let arch = m["architecture"].as_str().map(String::from);
        let vision = m["capabilities"]["vision"].as_bool();
        return match hit.or(insts.first()) {
            Some(i) => ServerInfo { arch, loaded: Some(true), ctx: i["config"]["context_length"].as_u64(), parallel: i["config"]["parallel"].as_u64(), vision, projector: None },
            None => ServerInfo { arch, loaded: Some(false), vision, ..Default::default() },
        };
    }
    ServerInfo::default()
}

// ---- 對話 ----

/// with_think：是否送出 think 欄位（舊版 Ollama 或不支援的模型會報錯，這時改成不送）
pub fn ollama_body(cfg: &AiConfig, msgs: &[ChatMessage], opt: &ChatOptions, with_think: bool) -> Value {
    let mut options = json!({ "temperature": opt.temperature });
    if let Some(v) = opt.top_p {
        options["top_p"] = json!(v);
    }
    if let Some(v) = opt.top_k {
        options["top_k"] = json!(v);
    }
    if let Some(v) = opt.repeat_penalty {
        options["repeat_penalty"] = json!(v);
    }
    if let Some(ctx) = cfg.ctx {
        options["num_ctx"] = json!(ctx);
    }
    let messages: Vec<Value> = msgs
        .iter()
        .map(|m| {
            let mut o = json!({ "role": m.role, "content": m.content });
            if !m.images.is_empty() {
                o["images"] = json!(m.images);
            }
            o
        })
        .collect();
    let mut body = json!({ "model": cfg.model, "stream": false, "options": options, "messages": messages });
    if opt.json {
        body["format"] = json!("json");
    }
    if with_think {
        // 有思考模式的模型（例如 Qwen3）預設關掉思考，速度快很多；使用者可以在提示詞設定開啟
        body["think"] = opt.ollama_think();
    }
    if let Some(n) = opt.top_logprobs {
        body["logprobs"] = json!(true);
        body["top_logprobs"] = json!(n);
    }
    body
}

pub fn openai_body(cfg: &AiConfig, msgs: &[ChatMessage], opt: &ChatOptions, json_mode: bool) -> Value {
    let messages: Vec<Value> = msgs
        .iter()
        .map(|m| {
            if m.images.is_empty() {
                json!({ "role": m.role, "content": m.content })
            } else {
                let mut parts = vec![json!({ "type": "text", "text": m.content })];
                parts.extend(m.images.iter().map(|b| json!({ "type": "image_url", "image_url": { "url": format!("data:image/jpeg;base64,{b}") } })));
                json!({ "role": m.role, "content": parts })
            }
        })
        .collect();
    let mut body = json!({ "model": cfg.model, "messages": messages, "temperature": opt.temperature, "stream": false });
    if json_mode {
        body["response_format"] = json!({ "type": "json_object" });
    }
    if let Some(v) = opt.top_p {
        body["top_p"] = json!(v);
    }
    // LM Studio 等本地服務的擴充參數（前端只在支援的服務送出）
    if let Some(v) = opt.top_k {
        body["top_k"] = json!(v);
    }
    if let Some(v) = opt.repeat_penalty {
        body["repeat_penalty"] = json!(v);
    }
    // 思考關閉（前端只對 LM Studio 送 false）：reasoning_effort "none" 讓 Qwen 等模型不先思考
    match (opt.think, opt.level()) {
        (Some(false), _) => body["reasoning_effort"] = json!("none"),
        (_, Some(l)) => body["reasoning_effort"] = json!(l),
        _ => {}
    }
    if let Some(n) = opt.top_logprobs {
        body["logprobs"] = json!(true);
        body["top_logprobs"] = json!(n);
    }
    body
}

/// 一個字（token）與它的前幾名候選（含自己）及機率的對數
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct TokenAlts {
    pub token: String,
    pub alts: Vec<(String, f64)>,
}

/// 從回覆取出每個字的候選：OpenAI 相容是 choices[0].logprobs.content，Ollama 是最上層或 message 裡的 logprobs。
/// 服務沒有回傳時是 None（不支援這個功能）。
pub fn parse_logprobs(v: &Value) -> Option<Vec<TokenAlts>> {
    let list = [&v["choices"][0]["logprobs"]["content"], &v["logprobs"], &v["message"]["logprobs"]].into_iter().find_map(|x| x.as_array())?;
    let out: Vec<TokenAlts> = list
        .iter()
        .filter_map(|t| {
            let token = t["token"].as_str()?.to_string();
            let alts = t["top_logprobs"]
                .as_array()
                .map(|a| a.iter().filter_map(|x| Some((x["token"].as_str()?.to_string(), x["logprob"].as_f64()?))).collect())
                .unwrap_or_default();
            Some(TokenAlts { token, alts })
        })
        .collect();
    (!out.is_empty()).then_some(out)
}

async fn post(cfg: &AiConfig, url: &str, body: &Value, key: Option<&str>) -> Result<(u16, String)> {
    let mut req = client()?.post(url).json(body);
    if let Some(k) = key {
        req = req.bearer_auth(k);
    }
    let res = req.send().await.map_err(|e| net_err(cfg, e))?;
    let status = res.status().as_u16();
    let text = res.text().await.map_err(|e| net_err(cfg, e))?;
    Ok((status, text))
}

/// 送出對話，回傳模型的文字回覆（測試用；程式裡用 chat_usage 順便記用量）。
#[cfg(test)]
pub async fn chat(cfg: &AiConfig, msgs: &[ChatMessage], opt: &ChatOptions) -> Result<String> {
    Ok(chat_usage(cfg, msgs, opt).await?.0)
}

/// 同 chat，另外回傳服務回報的 token 數（沒有回報時是 None）。
/// 內部一律用串流送出再接起來：不串流時要等整個回答生完才收到第一個位元組，
/// 本機模型生長回答超過逾時就被切斷；串流只要字還在出來就不會逾時（stream_client）。
pub async fn chat_usage(cfg: &AiConfig, msgs: &[ChatMessage], opt: &ChatOptions) -> Result<(String, Option<Usage>)> {
    let (text, usage, cut) = stream_core(cfg, msgs, opt, |_| {}).await?;
    if cut && opt.json {
        return Err(Error::Invalid(tr!(
            "AI 的回答達到長度上限被截斷，結果不完整：請到 AI 設定調高上下文長度，或減少一次處理的內容",
            "The AI's answer hit the length limit and was cut off: raise the context length in the AI settings, or process less at a time"
        ).into()));
    }
    Ok((text, usage))
}

/// 同 chat_usage，另外回傳每個字的候選與機率（opt.top_logprobs 要設定；服務不支援時是 None）。
pub async fn chat_logprobs(cfg: &AiConfig, msgs: &[ChatMessage], opt: &ChatOptions) -> Result<(String, Option<Vec<TokenAlts>>, Option<Usage>)> {
    let (text, v) = chat_value(cfg, msgs, opt).await?;
    Ok((text, parse_logprobs(&v), usage_of(&cfg.provider, &v)))
}

/// 不串流送出，回傳文字回覆與整份回覆。只剩候選機率（chat_logprobs）用：串流時拿不到完整的候選資料
async fn chat_value(cfg: &AiConfig, msgs: &[ChatMessage], opt: &ChatOptions) -> Result<(String, Value)> {
    match cfg.provider {
        Provider::Ollama => {
            let url = format!("{}/api/chat", base(cfg));
            let (mut status, mut text) = post(cfg, &url, &ollama_body(cfg, msgs, opt, true), None).await?;
            // 舊版 Ollama 或不支援思考開關的模型：拿掉 think 重試
            if status >= 400 && text.to_lowercase().contains("think") {
                (status, text) = post(cfg, &url, &ollama_body(cfg, msgs, opt, false), None).await?;
            }
            if status >= 400 {
                return Err(http_err(cfg, status, &text));
            }
            let v: Value = serde_json::from_str(&text).map_err(|_| Error::Invalid(tr!("AI 回覆格式不正確", "The AI reply is malformed").into()))?;
            if let Some(e) = v["error"].as_str() {
                return Err(http_err(cfg, 500, e));
            }
            Ok((v["message"]["content"].as_str().unwrap_or_default().to_string(), v))
        }
        Provider::Openai => {
            let url = format!("{}/chat/completions", base(cfg));
            let key = api_key(cfg)?;
            if cfg.key_name.is_some() && key.is_none() {
                return Err(Error::Invalid(tr!("還沒有設定 API 金鑰，請到 AI 設定輸入", "No API key set. Enter one in the AI settings.").into()));
            }
            let (mut status, mut text) = post(cfg, &url, &openai_body(cfg, msgs, opt, opt.json), key.as_deref()).await?;
            // 不支援 JSON 模式的伺服器：拿掉 response_format 重試（提示詞裡已經要求 JSON）
            if status == 400 && opt.json {
                (status, text) = post(cfg, &url, &openai_body(cfg, msgs, opt, false), key.as_deref()).await?;
            }
            if status >= 400 {
                return Err(http_err(cfg, status, &text));
            }
            let v: Value = serde_json::from_str(&text).map_err(|_| Error::Invalid(tr!("AI 回覆格式不正確", "The AI reply is malformed").into()))?;
            Ok((v["choices"][0]["message"]["content"].as_str().unwrap_or_default().to_string(), v))
        }
    }
}

// ---- 串流對話 ----

/// 送出請求並回傳還沒讀取內容的回應；狀態碼錯誤時先讀出內容給呼叫端判斷。
async fn open_stream(cfg: &AiConfig, url: &str, body: &Value, key: Option<&str>) -> Result<std::result::Result<reqwest::Response, (u16, String)>> {
    let mut req = stream_client()?.post(url).json(body);
    if let Some(k) = key {
        req = req.bearer_auth(k);
    }
    let res = req.send().await.map_err(|e| net_err(cfg, e))?;
    let status = res.status().as_u16();
    if status >= 400 {
        let text = res.text().await.map_err(|e| net_err(cfg, e))?;
        return Ok(Err((status, text)));
    }
    Ok(Ok(res))
}

/// 從串流的一行取出文字片段。Ollama：一行一個 JSON；OpenAI 相容：SSE 的 `data: {...}`。
/// 回傳 (片段, 是否結束)。
pub fn stream_piece(provider: &Provider, line: &str) -> Result<(String, bool)> {
    let line = line.trim();
    if line.is_empty() {
        return Ok((String::new(), false));
    }
    match provider {
        Provider::Ollama => {
            let v: Value = serde_json::from_str(line).map_err(|_| Error::Invalid(tr!("AI 回覆格式不正確", "The AI reply is malformed").into()))?;
            if let Some(e) = v["error"].as_str() {
                return Err(Error::Invalid(trf!("AI 服務回傳錯誤：{e}", "The AI service returned an error: {e}")));
            }
            Ok((v["message"]["content"].as_str().unwrap_or_default().to_string(), v["done"].as_bool().unwrap_or(false)))
        }
        Provider::Openai => {
            let Some(data) = line.strip_prefix("data:") else { return Ok((String::new(), false)) };
            let data = data.trim();
            if data == "[DONE]" {
                return Ok((String::new(), true));
            }
            let v: Value = serde_json::from_str(data).map_err(|_| Error::Invalid(tr!("AI 回覆格式不正確", "The AI reply is malformed").into()))?;
            if let Some(e) = v["error"]["message"].as_str() {
                return Err(Error::Invalid(trf!("AI 服務回傳錯誤：{e}", "The AI service returned an error: {e}")));
            }
            Ok((v["choices"][0]["delta"]["content"].as_str().unwrap_or_default().to_string(), false))
        }
    }
}

/// 串流的一行裡有沒有 token 數（Ollama 在 done 那一行；OpenAI 相容在 [DONE] 前的 usage 那一段）
pub fn stream_usage(provider: &Provider, line: &str) -> Option<Usage> {
    let line = line.trim();
    let data = match provider {
        Provider::Ollama => line,
        Provider::Openai => line.strip_prefix("data:")?.trim(),
    };
    let v: Value = serde_json::from_str(data).ok()?;
    usage_of(provider, &v)
}

/// 串流的一行是不是說「因為長度上限停下」（Ollama 的 done_reason、OpenAI 相容的 finish_reason 是 length）
pub fn stream_cut(provider: &Provider, line: &str) -> bool {
    let line = line.trim();
    let data = match provider {
        Provider::Ollama => line,
        Provider::Openai => match line.strip_prefix("data:") {
            Some(d) => d.trim(),
            None => return false,
        },
    };
    let Ok(v) = serde_json::from_str::<Value>(data) else { return false };
    let r = match provider {
        Provider::Ollama => &v["done_reason"],
        Provider::Openai => &v["choices"][0]["finish_reason"],
    };
    r.as_str() == Some("length")
}

/// 串流對話：每收到一段文字就呼叫 on_piece，最後回傳完整的回覆（測試用）。
#[cfg(test)]
pub async fn chat_stream(cfg: &AiConfig, msgs: &[ChatMessage], opt: &ChatOptions, on_piece: impl FnMut(&str)) -> Result<String> {
    Ok(chat_stream_usage(cfg, msgs, opt, on_piece).await?.0)
}

/// 同 chat_stream，另外回傳服務回報的 token 數。回答因為長度上限被截斷時，後面加一行說明（不然看起來像是講到一半當掉）。
pub async fn chat_stream_usage(cfg: &AiConfig, msgs: &[ChatMessage], opt: &ChatOptions, mut on_piece: impl FnMut(&str)) -> Result<(String, Option<Usage>)> {
    let (mut text, usage, cut) = stream_core(cfg, msgs, opt, &mut on_piece).await?;
    if cut {
        let note = format!(
            "\n\n{}",
            tr!("（回答達到長度上限，後面被截斷了：可以到 AI 設定調高上下文長度，或請 AI 接著說）", "(The answer hit the length limit and was cut off: raise the context length in the AI settings, or ask the AI to continue)")
        );
        on_piece(&note);
        text.push_str(&note);
    }
    Ok((text, usage))
}

/// 送出串流請求並讀完。回傳（完整文字、token 數、是否因為長度上限停下）。
/// 會照 opt.json 要求 JSON（OpenAI 相容的服務不支援時拿掉重試）。
async fn stream_core(cfg: &AiConfig, msgs: &[ChatMessage], opt: &ChatOptions, mut on_piece: impl FnMut(&str)) -> Result<(String, Option<Usage>, bool)> {
    let mut res = match cfg.provider {
        Provider::Ollama => {
            let url = format!("{}/api/chat", base(cfg));
            let body = |think_off| {
                let mut b = ollama_body(cfg, msgs, opt, think_off);
                b["stream"] = json!(true);
                b
            };
            let mut r = open_stream(cfg, &url, &body(true), None).await?;
            // 舊版 Ollama 或不支援思考開關的模型：拿掉 think 重試
            if matches!(&r, Err((_, t)) if t.to_lowercase().contains("think")) {
                r = open_stream(cfg, &url, &body(false), None).await?;
            }
            r.map_err(|(s, t)| http_err(cfg, s, &t))?
        }
        Provider::Openai => {
            let url = format!("{}/chat/completions", base(cfg));
            let key = api_key(cfg)?;
            if cfg.key_name.is_some() && key.is_none() {
                return Err(Error::Invalid(tr!("還沒有設定 API 金鑰，請到 AI 設定輸入", "No API key set. Enter one in the AI settings.").into()));
            }
            let mut b = openai_body(cfg, msgs, opt, opt.json);
            b["stream"] = json!(true);
            // 請服務在最後回報 token 數；不認得這個參數的服務會回 400，拿掉重試
            b["stream_options"] = json!({ "include_usage": true });
            let mut r = open_stream(cfg, &url, &b, key.as_deref()).await?;
            if matches!(&r, Err((400 | 422, _))) {
                b.as_object_mut().map(|o| o.remove("stream_options"));
                r = open_stream(cfg, &url, &b, key.as_deref()).await?;
            }
            // 不支援 JSON 模式的伺服器：再拿掉 response_format（提示詞裡已經要求 JSON）
            if opt.json && matches!(&r, Err((400 | 422, _))) {
                b.as_object_mut().map(|o| o.remove("response_format"));
                r = open_stream(cfg, &url, &b, key.as_deref()).await?;
            }
            r.map_err(|(s, t)| http_err(cfg, s, &t))?
        }
    };
    let mut buf: Vec<u8> = Vec::new();
    let mut full = String::new();
    let mut usage = None;
    let mut cut = false;
    let mut handle = |line: &[u8], full: &mut String| -> Result<bool> {
        // 以整行為單位解碼，避免把一個中文字的位元組切開
        let text = String::from_utf8_lossy(line);
        let (piece, done) = stream_piece(&cfg.provider, &text)?;
        if let Some(u) = stream_usage(&cfg.provider, &text) {
            usage = Some(u);
        }
        cut |= stream_cut(&cfg.provider, &text);
        if !piece.is_empty() {
            on_piece(&piece);
            full.push_str(&piece);
        }
        Ok(done)
    };
    'read: while let Some(chunk) = res.chunk().await.map_err(|e| net_err(cfg, e))? {
        buf.extend_from_slice(&chunk);
        while let Some(i) = buf.iter().position(|&b| b == b'\n') {
            let line: Vec<u8> = buf.drain(..=i).collect();
            if handle(&line, &mut full)? {
                break 'read;
            }
        }
    }
    if !buf.is_empty() {
        handle(&buf, &mut full)?;
    }
    Ok((full, usage, cut))
}

/// 從模型的回覆中取出 JSON：去掉 ```json 標記、思考區塊，必要時找第一個 { 到最後一個 }。
pub fn extract_json(text: &str) -> Result<Value> {
    let mut t = text.trim().to_string();
    // 有些模型會把思考過程放在 <think>…</think> 裡
    while let (Some(a), Some(b)) = (t.find("<think>"), t.find("</think>")) {
        if b < a {
            break;
        }
        t.replace_range(a..b + "</think>".len(), "");
    }
    let t = t.replace("```json", "").replace("```", "");
    let t = t.trim();
    if let Ok(v) = serde_json::from_str::<Value>(t) {
        return Ok(v);
    }
    if let (Some(a), Some(b)) = (t.find('{'), t.rfind('}')) {
        if a < b {
            if let Ok(v) = serde_json::from_str::<Value>(&t[a..=b]) {
                return Ok(v);
            }
        }
    }
    Err(Error::Invalid(tr!("模型回傳的不是有效的 JSON（可以再試一次，或換一個較大的模型）", "The model didn't return valid JSON (try again, or use a larger model)").into()))
}

// ---- 嵌入向量（個人知識庫） ----

/// 把多段文字轉成向量（順序和 texts 相同）。cfg.model 要是嵌入模型（例如 nomic-embed-text）。
pub async fn embed(cfg: &AiConfig, texts: &[String]) -> Result<Vec<Vec<f32>>> {
    let body = json!({ "model": cfg.model, "input": texts });
    let (url, key) = match cfg.provider {
        Provider::Ollama => (format!("{}/api/embed", base(cfg)), None),
        Provider::Openai => {
            let key = api_key(cfg)?;
            if cfg.key_name.is_some() && key.is_none() {
                return Err(Error::Invalid(tr!("還沒有設定 API 金鑰，請到 AI 設定輸入", "No API key set. Enter one in the AI settings.").into()));
            }
            (format!("{}/embeddings", base(cfg)), key)
        }
    };
    let (status, text) = post(cfg, &url, &body, key.as_deref()).await?;
    if status >= 400 {
        // 選到對話模型：多半回「does not support embeddings」
        if text.to_lowercase().contains("embed") {
            return Err(Error::Invalid(trf!("「{}」不是嵌入模型，請在「個人知識庫」設定選擇嵌入模型（例如 nomic-embed-text）", "“{}” isn't an embedding model. Choose one (e.g. nomic-embed-text) in the Personal knowledge base settings.", cfg.model)));
        }
        return Err(http_err(cfg, status, &text));
    }
    let v: Value = serde_json::from_str(&text).map_err(|_| Error::Invalid(tr!("嵌入模型回傳的格式不正確", "The embedding model returned a malformed reply").into()))?;
    parse_embeddings(&cfg.provider, &v, texts.len())
}

// ---- 下載模型（Ollama） ----

/// 下載進度：status 是 Ollama 的狀態文字（pulling manifest、downloading…、success）；total／completed 是位元組
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PullProgress {
    pub status: String,
    pub total: u64,
    pub completed: u64,
}

/// 解析 /api/pull 串流的一行；Ollama 回報錯誤時回傳 Err
pub fn parse_pull_line(line: &str) -> Result<Option<PullProgress>> {
    let line = line.trim();
    if line.is_empty() {
        return Ok(None);
    }
    let v: Value = serde_json::from_str(line).map_err(|_| Error::Invalid(tr!("Ollama 回傳的格式不正確", "Ollama returned a malformed reply").into()))?;
    if let Some(e) = v["error"].as_str() {
        return Err(Error::Invalid(trf!("下載失敗：{e}", "Download failed: {e}")));
    }
    Ok(Some(PullProgress { status: v["status"].as_str().unwrap_or("").to_string(), total: v["total"].as_u64().unwrap_or(0), completed: v["completed"].as_u64().unwrap_or(0) }))
}

/// 用 Ollama 下載模型（/api/pull）。下載可能要好幾分鐘，所以不設整體逾時，只設連線逾時。
pub async fn pull(cfg: &AiConfig, mut on_progress: impl FnMut(PullProgress)) -> Result<()> {
    if !matches!(cfg.provider, Provider::Ollama) {
        return Err(Error::Invalid(tr!("只有 Ollama 能從程式裡下載模型", "Only Ollama models can be downloaded from the app").into()));
    }
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| Error::Invalid(trf!("無法建立連線：{e}", "Can't create the connection: {e}")))?;
    let mut res = client
        .post(format!("{}/api/pull", base(cfg)))
        .json(&json!({ "model": cfg.model, "stream": true }))
        .send()
        .await
        .map_err(|e| net_err(cfg, e))?;
    let status = res.status().as_u16();
    if status >= 400 {
        let text = res.text().await.unwrap_or_default();
        return Err(Error::Invalid(trf!("下載失敗（HTTP {status}）：{}", "Download failed (HTTP {status}): {}", text.chars().take(160).collect::<String>())));
    }
    let mut buf: Vec<u8> = Vec::new();
    let mut ok = false;
    let mut handle = |line: &[u8]| -> Result<()> {
        if let Some(p) = parse_pull_line(&String::from_utf8_lossy(line))? {
            ok |= p.status == "success";
            on_progress(p);
        }
        Ok(())
    };
    while let Some(chunk) = res.chunk().await.map_err(|e| net_err(cfg, e))? {
        buf.extend_from_slice(&chunk);
        while let Some(i) = buf.iter().position(|&b| b == b'\n') {
            let line: Vec<u8> = buf.drain(..=i).collect();
            handle(&line)?;
        }
    }
    handle(&buf)?;
    if !ok {
        return Err(Error::Invalid(tr!("下載沒有完成，請再試一次", "The download didn't finish. Try again.").into()));
    }
    Ok(())
}

/// 從回應取出向量；數量和送出的段落數不同時當成錯誤（多半不是嵌入模型）。
pub fn parse_embeddings(provider: &Provider, v: &Value, n: usize) -> Result<Vec<Vec<f32>>> {
    let to_vec = |a: &Value| a.as_array().map(|xs| xs.iter().filter_map(|x| x.as_f64().map(|f| f as f32)).collect::<Vec<f32>>());
    let out: Vec<Vec<f32>> = match provider {
        Provider::Ollama => v["embeddings"].as_array().into_iter().flatten().filter_map(to_vec).collect(),
        Provider::Openai => {
            let mut items: Vec<(i64, Vec<f32>)> = v["data"]
                .as_array()
                .into_iter()
                .flatten()
                .enumerate()
                .filter_map(|(i, d)| to_vec(&d["embedding"]).map(|e| (d["index"].as_i64().unwrap_or(i as i64), e)))
                .collect();
            items.sort_by_key(|x| x.0);
            items.into_iter().map(|x| x.1).collect()
        }
    };
    if out.len() != n || out.iter().any(|e| e.is_empty()) {
        return Err(Error::Invalid(tr!("嵌入模型回傳的向量數量不對（請確認選的是嵌入模型）", "The embedding model returned the wrong number of vectors (make sure it's an embedding model)").into()));
    }
    Ok(out)
}

// ---- 中止 ----

/// 進行中的請求，可以用 id 中止（例如文件分析按「中止」）。
#[derive(Default)]
pub struct Running(Mutex<HashMap<String, tokio::task::AbortHandle>>);

impl Running {
    pub fn insert(&self, id: String, h: tokio::task::AbortHandle) {
        if let Ok(mut m) = self.0.lock() {
            m.insert(id, h);
        }
    }
    pub fn remove(&self, id: &str) {
        if let Ok(mut m) = self.0.lock() {
            m.remove(id);
        }
    }
    pub fn abort(&self, id: &str) -> bool {
        match self.0.lock().ok().and_then(|mut m| m.remove(id)) {
            Some(h) => {
                h.abort();
                true
            }
            None => false,
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn logprobs_openai_and_ollama() {
        let o = json!({"choices":[{"message":{"content":"貓"},"logprobs":{"content":[{"token":"貓","logprob":-0.1,"top_logprobs":[{"token":"貓","logprob":-0.1},{"token":"狗","logprob":-2.5}]}]}}]});
        let got = super::parse_logprobs(&o).unwrap();
        assert_eq!(got[0].token, "貓");
        assert_eq!(got[0].alts[1], ("狗".to_string(), -2.5));
        let l = json!({"message":{"content":"a"},"logprobs":[{"token":"a","logprob":-0.2,"top_logprobs":[{"token":"a","logprob":-0.2}]}]});
        assert_eq!(super::parse_logprobs(&l).unwrap().len(), 1);
        assert!(super::parse_logprobs(&json!({"choices":[{"message":{"content":"x"}}]})).is_none());
    }

    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    fn cfg(provider: Provider, base_url: String) -> AiConfig {
        AiConfig { provider, base_url, model: "m".into(), ctx: Some(8192), key_name: None }
    }
    fn msg(text: &str) -> Vec<ChatMessage> {
        vec![ChatMessage { role: "user".into(), content: text.into(), images: vec![] }]
    }
    const JSON_OPT: ChatOptions =
        ChatOptions { temperature: 0.2, json: true, top_p: None, top_k: None, repeat_penalty: None, think: None, think_level: None, feature: None, day: None, top_logprobs: None };

    /// 極簡的假 HTTP 伺服器：依序回應 responses，並把收到的請求內容回傳。
    fn mock(responses: Vec<(u16, &'static str)>) -> (String, std::thread::JoinHandle<Vec<String>>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", l.local_addr().unwrap());
        let h = std::thread::spawn(move || {
            let mut seen = Vec::new();
            for (status, body) in responses {
                let (mut s, _) = l.accept().unwrap();
                let mut buf = vec![0u8; 65536];
                let mut req = String::new();
                loop {
                    let n = s.read(&mut buf).unwrap();
                    req.push_str(&String::from_utf8_lossy(&buf[..n]));
                    if let Some(i) = req.find("\r\n\r\n") {
                        let len = req[..i].lines().find_map(|l| l.to_lowercase().strip_prefix("content-length: ").map(|v| v.trim().parse::<usize>().unwrap())).unwrap_or(0);
                        if req.len() >= i + 4 + len {
                            break;
                        }
                    }
                }
                seen.push(req);
                let resp = format!("HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                s.write_all(resp.as_bytes()).unwrap();
            }
            seen
        });
        (url, h)
    }

    #[test]
    fn parses_pull_progress_and_errors() {
        assert_eq!(parse_pull_line("").unwrap(), None);
        let p = parse_pull_line(r#"{"status":"pulling abc","digest":"x","total":100,"completed":40}"#).unwrap().unwrap();
        assert_eq!((p.status.as_str(), p.total, p.completed), ("pulling abc", 100, 40));
        assert_eq!(parse_pull_line(r#"{"status":"success"}"#).unwrap().unwrap().status, "success");
        assert!(parse_pull_line(r#"{"error":"pull model manifest: file does not exist"}"#).unwrap_err().to_string().contains("file does not exist"));
    }

    #[tokio::test]
    async fn pull_streams_progress_until_success() {
        let (url, h) = mock(vec![(200, "{\"status\":\"pulling manifest\"}\n{\"status\":\"downloading\",\"total\":10,\"completed\":5}\n{\"status\":\"success\"}\n")]);
        let mut seen = Vec::new();
        pull(&cfg(Provider::Ollama, url), |p| seen.push(p.status)).await.unwrap();
        assert_eq!(seen, vec!["pulling manifest", "downloading", "success"]);
        assert!(h.join().unwrap()[0].contains("/api/pull"));
        // 沒有收到 success 就結束：當成沒下載完
        let (url, _h) = mock(vec![(200, "{\"status\":\"downloading\"}\n")]);
        assert!(pull(&cfg(Provider::Ollama, url), |_| {}).await.is_err());
        assert!(pull(&cfg(Provider::Openai, "http://x".into()), |_| {}).await.is_err());
    }

    #[test]
    fn parses_embeddings_from_both_apis() {
        let o = parse_embeddings(&Provider::Ollama, &json!({"embeddings": [[0.1, 0.2], [0.3, 0.4]]}), 2).unwrap();
        assert_eq!(o.len(), 2);
        assert!((o[1][0] - 0.3).abs() < 1e-6);
        // OpenAI 相容：照 index 排回原本的順序
        let a = parse_embeddings(&Provider::Openai, &json!({"data": [{"index": 1, "embedding": [2.0]}, {"index": 0, "embedding": [1.0]}]}), 2).unwrap();
        assert_eq!(a, vec![vec![1.0], vec![2.0]]);
        assert!(parse_embeddings(&Provider::Ollama, &json!({"embeddings": [[0.1]]}), 2).is_err());
        assert!(parse_embeddings(&Provider::Openai, &json!({"message": "x"}), 1).is_err());
    }

    #[tokio::test]
    async fn embed_posts_to_the_right_endpoint() {
        let (url, h) = mock(vec![(200, r#"{"embeddings":[[1,0],[0,1]]}"#), (400, r#"{"error":""llama3" does not support embeddings"}"#)]);
        let c = cfg(Provider::Ollama, url);
        let v = embed(&c, &["a".into(), "b".into()]).await.unwrap();
        assert_eq!(v.len(), 2);
        let e = embed(&c, &["a".into()]).await.unwrap_err().to_string();
        assert!(e.contains("嵌入模型") || e.contains("embedding model"), "{e}");
        let seen = h.join().unwrap();
        assert!(seen[0].starts_with("POST /api/embed"));
        assert!(seen[0].contains(r#""input":["a","b"]"#));
    }

    #[test]
    fn reads_token_usage() {
        assert_eq!(usage_of(&Provider::Ollama, &json!({"prompt_eval_count": 12, "eval_count": 3})), Some(Usage { prompt: 12, completion: 3 }));
        assert_eq!(usage_of(&Provider::Ollama, &json!({"message": {}})), None);
        assert_eq!(usage_of(&Provider::Openai, &json!({"usage": {"prompt_tokens": 7, "completion_tokens": 2}})), Some(Usage { prompt: 7, completion: 2 }));
        assert_eq!(stream_usage(&Provider::Openai, r#"data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":1}}"#), Some(Usage { prompt: 5, completion: 1 }));
        assert_eq!(stream_usage(&Provider::Openai, "data: [DONE]"), None);
        assert_eq!(stream_usage(&Provider::Ollama, r#"{"done":true,"prompt_eval_count":9,"eval_count":4}"#), Some(Usage { prompt: 9, completion: 4 }));
    }

    #[test]
    fn extract_json_handles_fences_think_and_noise() {
        assert_eq!(extract_json("```json\n{\"a\":1}\n```").unwrap(), json!({"a":1}));
        assert_eq!(extract_json("<think>先想想 {x}</think>{\"a\":2}").unwrap(), json!({"a":2}));
        assert_eq!(extract_json("好的，結果如下：{\"a\":3} 希望有幫助").unwrap(), json!({"a":3}));
        assert!(extract_json("沒有 JSON").is_err());
    }

    #[test]
    fn bodies_follow_each_api() {
        let c = cfg(Provider::Ollama, "http://x".into());
        let m = vec![ChatMessage { role: "user".into(), content: "看圖".into(), images: vec!["AAA".into()] }];
        let o = ollama_body(&c, &m, &JSON_OPT, true);
        assert_eq!(o["format"], "json");
        assert_eq!(o["think"], false);
        assert_eq!(o["options"]["num_ctx"], 8192);
        assert_eq!(o["messages"][0]["images"][0], "AAA");
        let b = openai_body(&c, &m, &JSON_OPT, true);
        assert_eq!(b["response_format"]["type"], "json_object");
        assert_eq!(b["messages"][0]["content"][1]["image_url"]["url"], "data:image/jpeg;base64,AAA");
    }

    #[test]
    fn lmstudio_loaded_config() {
        let v = json!({ "models": [
            { "key": "embed", "loaded_instances": [] },
            { "key": "qwen-27b", "architecture": "qwen35", "loaded_instances": [
                { "id": "fast", "config": { "context_length": 16384, "parallel": 4 } }
            ] },
            { "key": "idle-model", "architecture": "gemma3", "loaded_instances": [], "capabilities": { "vision": true } }
        ] });
        let loaded = ServerInfo { arch: Some("qwen35".into()), loaded: Some(true), ctx: Some(16384), parallel: Some(4), vision: None, projector: None };
        // 用模型 key 或載入時的識別名都找得到
        assert_eq!(lmstudio_info(&v, "qwen-27b"), loaded);
        assert_eq!(lmstudio_info(&v, "fast"), loaded);
        assert_eq!(lmstudio_info(&v, "idle-model"), ServerInfo { arch: Some("gemma3".into()), loaded: Some(false), vision: Some(true), ..Default::default() });
        assert_eq!(lmstudio_info(&v, "nope"), ServerInfo::default());
        assert_eq!(lmstudio_info(&json!({ "error": "x" }), "fast"), ServerInfo::default());
    }

    #[test]
    fn optional_params_are_sent_only_when_set() {
        let c = cfg(Provider::Ollama, "http://x".into());
        let o = ollama_body(&c, &msg("x"), &JSON_OPT, true);
        assert!(o["options"].get("top_p").is_none());
        let opt = ChatOptions { temperature: 0.7, top_p: Some(0.9), top_k: Some(40), repeat_penalty: Some(1.1), think: Some(true), think_level: Some("high".into()), ..Default::default() };
        let o = ollama_body(&c, &msg("x"), &opt, true);
        assert_eq!((o["options"]["top_k"].clone(), o["think"].clone()), (json!(40), json!("high")));
        assert!((o["options"]["top_p"].as_f64().unwrap() - 0.9).abs() < 1e-6);
        let off = ChatOptions { think: Some(false), think_level: Some("high".into()), ..Default::default() };
        assert_eq!(ollama_body(&c, &msg("x"), &off, true)["think"], false);
        let on = ChatOptions { think: Some(true), think_level: Some("extreme".into()), ..Default::default() };
        assert_eq!(ollama_body(&c, &msg("x"), &on, true)["think"], true);
        let b = openai_body(&c, &msg("x"), &opt, false);
        assert_eq!((b["top_k"].clone(), b["reasoning_effort"].clone()), (json!(40), json!("high")));
        assert!(openai_body(&c, &msg("x"), &JSON_OPT, false).get("reasoning_effort").is_none());
        assert_eq!(openai_body(&c, &msg("x"), &off, false)["reasoning_effort"], "none");
    }

    #[tokio::test]
    async fn ollama_chat_and_think_fallback() {
        let (url, h) = mock(vec![
            (400, r#"{"error":"think value \"false\" is not supported for this model"}"#),
            (200, r#"{"message":{"role":"assistant","content":"{\"ok\":true}"}}"#),
        ]);
        let out = chat(&cfg(Provider::Ollama, url), &msg("hi"), &JSON_OPT).await.unwrap();
        assert_eq!(extract_json(&out).unwrap(), json!({"ok": true}));
        let reqs = h.join().unwrap();
        assert!(reqs[0].contains("\"think\":false"));
        assert!(!reqs[1].contains("\"think\""));
    }

    #[tokio::test]
    async fn openai_chat_retries_without_json_mode() {
        // 串流：先拿掉 stream_options 再試一次，還是 400 才拿掉 response_format
        let (url, h) = mock(vec![
            (400, r#"{"error":{"message":"response_format not supported"}}"#),
            (400, r#"{"error":{"message":"response_format not supported"}}"#),
            (200, "data: {\"choices\":[{\"delta\":{\"content\":\"{\\\"n\\\":1}\"}}]}\n\ndata: [DONE]\n\n"),
        ]);
        let out = chat(&cfg(Provider::Openai, url), &msg("hi"), &JSON_OPT).await.unwrap();
        assert_eq!(extract_json(&out).unwrap(), json!({"n": 1}));
        let reqs = h.join().unwrap();
        assert!(reqs[0].contains("response_format"));
        assert!(reqs[1].contains("response_format"));
        assert!(!reqs[2].contains("response_format"));
    }

    #[test]
    fn detects_length_cut() {
        assert!(stream_cut(&Provider::Ollama, r#"{"done":true,"done_reason":"length"}"#));
        assert!(!stream_cut(&Provider::Ollama, r#"{"done":true,"done_reason":"stop"}"#));
        assert!(stream_cut(&Provider::Openai, r#"data: {"choices":[{"delta":{},"finish_reason":"length"}]}"#));
        assert!(!stream_cut(&Provider::Openai, "data: [DONE]"));
    }

    #[tokio::test]
    async fn cut_answers_say_so() {
        let cut = "{\"message\":{\"content\":\"一半\"},\"done\":false}\n{\"message\":{\"content\":\"\"},\"done\":true,\"done_reason\":\"length\"}\n";
        // 一般回答：後面加說明
        let (url, _h) = mock(vec![(200, cut)]);
        let out = chat_stream(&cfg(Provider::Ollama, url), &msg("hi"), &ChatOptions::default(), |_| {}).await.unwrap();
        assert!(out.starts_with("一半") && out.contains("長度上限"), "{out}");
        // 要 JSON 的：結果不完整，直接說明原因
        let (url, _h) = mock(vec![(200, cut)]);
        let e = chat(&cfg(Provider::Ollama, url), &msg("hi"), &JSON_OPT).await.unwrap_err().to_string();
        assert!(e.contains("長度上限"), "{e}");
    }

    #[tokio::test]
    async fn errors_are_translated() {
        let (url, _h) = mock(vec![(404, r#"{"error":"model 'm' not found, try pulling it first"}"#)]);
        let e = chat(&cfg(Provider::Ollama, url), &msg("hi"), &JSON_OPT).await.unwrap_err().to_string();
        assert!(e.contains("找不到模型"), "{e}");
        let e = chat(&cfg(Provider::Ollama, "http://127.0.0.1:1".into()), &msg("hi"), &JSON_OPT).await.unwrap_err().to_string();
        assert!(e.contains("無法連線"), "{e}");
    }

    #[test]
    fn http_errors_point_to_the_right_setting() {
        let c = AiConfig { model: "no-such-model".into(), ..cfg(Provider::Openai, "https://api.example.com/v1".into()) };
        let e = |status, body: &str| http_err(&c, status, body).to_string();
        // DeepSeek：模型名稱不對是 HTTP 400，訊息裡提到傳過去的名稱
        assert!(e(400, r#"{"error":{"message":"The supported API model names are a, b, but you passed no-such-model."}}"#).contains("找不到模型"));
        assert!(e(404, r#"{"error":{"code":"model_not_found"}}"#).contains("找不到模型"));
        // 沒提到模型的 404 是位址不對
        let path = e(404, "Not Found");
        assert!(path.contains("位址") && !path.contains("找不到模型"), "{path}");
        assert!(e(402, r#"{"error":{"message":"Insufficient Balance"}}"#).contains("餘額不足"));
        assert!(e(401, "").contains("金鑰"));
        // 其他 400 照原樣列出服務的訊息
        assert!(e(400, "bad request").contains("HTTP 400"));
    }

    #[tokio::test]
    async fn streams_pieces_for_both_apis() {
        let opt = ChatOptions { temperature: 0.2, ..Default::default() };
        let (url, h) = mock(vec![
            (400, r#"{"error":"think value \"false\" is not supported for this model"}"#),
            (200, "{\"message\":{\"content\":\"草莓\"},\"done\":false}\n{\"message\":{\"content\":\"蛋糕\\n@節點 x\"},\"done\":false}\n{\"message\":{\"content\":\"\"},\"done\":true}\n"),
        ]);
        let mut got = Vec::new();
        let full = chat_stream(&cfg(Provider::Ollama, url), &msg("hi"), &opt, |p| got.push(p.to_string())).await.unwrap();
        assert_eq!(got, vec!["草莓", "蛋糕\n@節點 x"]);
        assert_eq!(full, "草莓蛋糕\n@節點 x");
        let reqs = h.join().unwrap();
        assert!(reqs[0].contains("\"stream\":true") && reqs[0].contains("\"think\":false"));
        assert!(!reqs[1].contains("\"think\""));

        let (url, _h) = mock(vec![(200, "data: {\"choices\":[{\"delta\":{\"content\":\"甲\"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"乙\"}}]}\n\ndata: [DONE]\n\n")]);
        let full = chat_stream(&cfg(Provider::Openai, url), &msg("hi"), &opt, |_| {}).await.unwrap();
        assert_eq!(full, "甲乙");

        let (url, _h) = mock(vec![(404, r#"{"error":"model 'm' not found"}"#)]);
        let e = chat_stream(&cfg(Provider::Ollama, url), &msg("hi"), &opt, |_| {}).await.unwrap_err().to_string();
        assert!(e.contains("找不到模型"), "{e}");
    }

    #[tokio::test]
    async fn lists_models_for_both_apis() {
        let (url, _h) = mock(vec![(200, r#"{"models":[{"name":"b:latest"},{"name":"a:7b"}]}"#)]);
        assert_eq!(list_models(&cfg(Provider::Ollama, url)).await.unwrap(), vec!["a:7b", "b:latest"]);
        let (url, _h) = mock(vec![(200, r#"{"data":[{"id":"gpt-x"}]}"#)]);
        assert_eq!(list_models(&cfg(Provider::Openai, url)).await.unwrap(), vec!["gpt-x"]);
    }
}

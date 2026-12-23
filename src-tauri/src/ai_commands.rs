//! 前端可以呼叫的 AI 指令。實際的請求都在 ai 模組裡。

use serde_json::Value;
use tauri::ipc::Channel;
use tauri::State;


use crate::ai::{self, keys, AiConfig, ChatMessage, ChatOptions, Running, Usage};
use crate::store::{Error, Result};

fn usage_path(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    crate::paths::config(app).ok().map(|d| d.join("usage.json"))
}

/// 記下用量（失敗不影響回覆）
fn note_usage(app: &tauri::AppHandle, cfg: &AiConfig, opt: &ChatOptions, msgs: &[ChatMessage], usage: Option<Usage>, reply: &str) {
    let (Some(path), Some(day)) = (usage_path(app), opt.day.as_deref()) else { return };
    let feature = opt.feature.as_deref().unwrap_or("other");
    let _ = crate::usage::record(&path, day, cfg, feature, usage, || msgs.iter().map(|m| m.content.as_str()).collect::<Vec<_>>().join("\n"), reply);
}

/// AI 用量統計（設定頁顯示）
#[tauri::command]
pub fn usage_load(app: tauri::AppHandle) -> Value {
    usage_path(&app).map(|p| crate::usage::load(&p)).unwrap_or_else(|| serde_json::json!({ "days": {} }))
}

#[tauri::command]
pub fn usage_clear(app: tauri::AppHandle) -> Result<()> {
    match usage_path(&app) {
        Some(p) => crate::usage::clear(&p),
        None => Ok(()),
    }
}

#[tauri::command]
pub async fn ai_models(cfg: AiConfig) -> Result<Vec<String>> {
    ai::list_models(&cfg).await
}

#[tauri::command]
pub async fn ai_has_vision(cfg: AiConfig) -> Result<bool> {
    ai::has_vision(&cfg).await
}

/// 服務那邊的狀態（模型架構；LM Studio 載入的上下文與平行數），設定頁提醒用
#[tauri::command]
pub async fn ai_server_info(cfg: AiConfig) -> ai::ServerInfo {
    ai::server_info(&cfg).await
}

/// 送出對話。request_id 用來中止（ai_cancel）；json 為 true 時回傳解析好的 JSON，否則回傳文字。
#[tauri::command]
pub async fn ai_chat(
    app: tauri::AppHandle,
    running: State<'_, Running>,
    cfg: AiConfig,
    messages: Vec<ChatMessage>,
    options: ChatOptions,
    request_id: Option<String>,
) -> Result<Value> {
    let json = options.json;
    let task = tokio::spawn(async move {
        let (text, usage) = ai::chat_usage(&cfg, &messages, &options).await?;
        note_usage(&app, &cfg, &options, &messages, usage, &text);
        Ok::<_, Error>(text)
    });
    if let Some(id) = &request_id {
        running.insert(id.clone(), task.abort_handle());
    }
    let res = task.await;
    if let Some(id) = &request_id {
        running.remove(id);
    }
    let text = match res {
        Ok(r) => r?,
        Err(e) if e.is_cancelled() => return Err(Error::Invalid(tr!("已中止", "Aborted").into())),
        Err(e) => return Err(Error::Invalid(trf!("AI 請求失敗：{e}", "AI request failed: {e}"))),
    };
    if json {
        ai::extract_json(&text)
    } else {
        Ok(Value::String(text))
    }
}

/// 送出對話並要求每個字的候選與機率（演化資料的「猶豫處分岔」實驗）。回傳 { text, tokens }，服務不支援時 tokens 是 null。
#[tauri::command]
pub async fn ai_chat_logprobs(
    app: tauri::AppHandle,
    running: State<'_, Running>,
    cfg: AiConfig,
    messages: Vec<ChatMessage>,
    options: ChatOptions,
    request_id: Option<String>,
) -> Result<Value> {
    let task = tokio::spawn(async move {
        let (text, tokens, usage) = ai::chat_logprobs(&cfg, &messages, &options).await?;
        note_usage(&app, &cfg, &options, &messages, usage, &text);
        Ok::<_, Error>(serde_json::json!({ "text": text, "tokens": tokens }))
    });
    if let Some(id) = &request_id {
        running.insert(id.clone(), task.abort_handle());
    }
    let res = task.await;
    if let Some(id) = &request_id {
        running.remove(id);
    }
    match res {
        Ok(r) => r,
        Err(e) if e.is_cancelled() => Err(Error::Invalid(tr!("已中止", "Aborted").into())),
        Err(e) => Err(Error::Invalid(trf!("AI 請求失敗：{e}", "AI request failed: {e}"))),
    }
}

/// 串流對話：每收到一段文字就從 on_piece 傳給前端，結束時回傳完整的回覆。request_id 用來中止（ai_cancel）。
#[tauri::command]
pub async fn ai_chat_stream(
    app: tauri::AppHandle,
    running: State<'_, Running>,
    cfg: AiConfig,
    messages: Vec<ChatMessage>,
    options: ChatOptions,
    request_id: Option<String>,
    on_piece: Channel<String>,
) -> Result<String> {
    let task = tokio::spawn(async move {
        let (text, usage) = ai::chat_stream_usage(&cfg, &messages, &options, |p| {
            let _ = on_piece.send(p.to_string());
        })
        .await?;
        note_usage(&app, &cfg, &options, &messages, usage, &text);
        Ok::<_, Error>(text)
    });
    if let Some(id) = &request_id {
        running.insert(id.clone(), task.abort_handle());
    }
    let res = task.await;
    if let Some(id) = &request_id {
        running.remove(id);
    }
    match res {
        Ok(r) => r,
        Err(e) if e.is_cancelled() => Err(Error::Invalid(tr!("已中止", "Aborted").into())),
        Err(e) => Err(Error::Invalid(trf!("AI 請求失敗：{e}", "AI request failed: {e}"))),
    }
}

#[tauri::command]
pub fn ai_cancel(running: State<Running>, request_id: String) -> bool {
    running.abort(&request_id)
}

#[tauri::command]
pub fn ai_key_set(name: String, key: String) -> Result<()> {
    keys::set(&name, &key)
}

#[tauri::command]
pub fn ai_key_delete(name: String) -> Result<()> {
    keys::delete(&name)
}

#[tauri::command]
pub fn ai_key_exists(name: String) -> Result<bool> {
    keys::exists(&name)
}

/// 把多段文字轉成向量（順序和 texts 相同；AI 排版的向量分群用）。文字前面加嵌入模型要的文件前綴。request_id 用來中止（ai_cancel）。
#[tauri::command]
pub async fn ai_embed(running: State<'_, Running>, cfg: AiConfig, texts: Vec<String>, request_id: Option<String>) -> Result<Vec<Vec<f32>>> {
    let task = tokio::spawn(async move {
        let (doc, _) = crate::kb_commands::embed_prefix(&cfg.model);
        let texts: Vec<String> = texts.into_iter().map(|t| format!("{doc}{t}")).collect();
        ai::embed(&cfg, &texts).await
    });
    if let Some(id) = &request_id {
        running.insert(id.clone(), task.abort_handle());
    }
    let res = task.await;
    if let Some(id) = &request_id {
        running.remove(id);
    }
    match res {
        Ok(r) => r,
        Err(e) if e.is_cancelled() => Err(Error::Invalid(tr!("已中止", "Aborted").into())),
        Err(e) => Err(Error::Invalid(trf!("AI 請求失敗：{e}", "AI request failed: {e}"))),
    }
}

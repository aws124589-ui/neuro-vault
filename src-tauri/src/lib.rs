#[macro_use]
mod i18n;
mod ai;
mod ai_commands;
mod commands;
mod doc_commands;
pub(crate) mod kb_commands;
mod lock;
mod paths;
mod settings;
mod usage;
mod chat_export;
mod store;
mod startup;
mod setup;

use std::sync::Mutex;

use tauri::Manager;

use commands::{Vault, VaultState};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    startup::install_panic_hook();
    if !startup::webview2_ready() {
        std::process::exit(1);
    }
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            // 先讀設定裡的語言，讓錯誤訊息與第一次建立的資料跟著語言
            if let Ok(dir) = paths::config(app) {
                let s = settings::load(&dir.join("settings.json"));
                i18n::set_lang(s.get("lang").and_then(|v| v.as_str()).unwrap_or(i18n::DEFAULT_LANG));
            }
            // 知識庫目前固定放在程式資料夾下的 vault/；之後再讓使用者選擇位置
            let dir = paths::data(app)?.join("vault");
            std::fs::create_dir_all(dir.join("files"))?;
            let conn = store::open(&dir.join("vault.db"))?;
            store::tabs::ensure_default(&conn)?;
            // 節點已經刪掉的書僮對話（刪除後先留著讓復原接得回來，下次啟動才清；加密分頁的不在這裡，不受影響）
            if let Err(e) = store::chats::delete_orphans(&conn) {
                eprintln!("clean tutor chats: {e}");
            }
            app.manage(ai::Running::default());
            app.manage(doc_commands::Picked::default());
            app.manage(std::sync::Arc::new(chat_export::Exports::default()));
            app.manage(Vault(Mutex::new(VaultState::new(conn)?)));
            // 解鎖分頁的修改：停止操作幾秒後在背景重新加密寫回（commands.rs 開頭的說明）
            let h = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(1));
                if let Ok(s) = h.state::<Vault>().0.lock() {
                    if let Err(e) = s.flush_due() {
                        eprintln!("flush locked tabs: {e}");
                    }
                }
            });
            Ok(())
        })
        // 記下使用者拖進視窗的檔案，文件分析只接受這些路徑
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                window.state::<doc_commands::Picked>().add_dropped(paths);
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::tabs_list,
            commands::tab_node_counts,
            commands::tab_stats,
            commands::tab_create,
            commands::tab_duplicate,
            commands::tab_rename,
            commands::tab_move,
            commands::tab_delete,
            commands::tab_set_camera,
            commands::tab_set_zone,
            commands::tab_replace_content,
            commands::active_tab_get,
            commands::active_tab_set,
            commands::nodes_list,
            commands::node_create,
            commands::node_update,
            commands::nodes_set_positions,
            commands::node_delete,
            commands::relations_list,
            commands::relation_create,
            commands::relation_retype,
            commands::relation_delete,
            commands::relations_create_many,
            commands::search,
            commands::library_list,
            commands::tab_merge,
            commands::nodes_carry,
            commands::library_usage,
            commands::attachments_list,
            commands::attachment_add,
            commands::attachment_remove,
            commands::attachment_open,
            commands::export_json,
            commands::import_read,
            commands::import_apply,
            commands::import_check_backup,
            commands::import_check_current,
            commands::e2e_export,
            commands::settings_load,
            ai_commands::usage_load,
            doc_commands::chat_export_open,
            doc_commands::chat_export_items,
            doc_commands::chat_export_close,
            commands::chats_imported,
            commands::chat_nodes_add,
            commands::chat_get,
            commands::chat_nodes_of,
            ai_commands::usage_clear,
            commands::settings_save,
            commands::settings_export,
            commands::settings_import_read,
            commands::data_dir,
            commands::set_lang,
            commands::data_dir_open,
            commands::chats_list,
            commands::chat_counts,
            commands::chat_messages,
            commands::chat_of_node,
            commands::chat_for_node,
            commands::chat_create,
            commands::chat_append,
            commands::chat_rename,
            commands::chat_delete,
            commands::chat_message_delete,
            commands::chats_clear,
            commands::lock_status,
            commands::password_set,
            commands::password_change,
            commands::password_remove,
            commands::tab_protect,
            commands::tab_unlock,
            commands::tab_relock,
            commands::lock_all,
            commands::tab_unprotect,
            ai_commands::ai_models,
            ai_commands::ai_has_vision,
            ai_commands::ai_server_info,
            ai_commands::ai_chat,
            ai_commands::ai_chat_stream,
            ai_commands::ai_chat_logprobs,
            kb_commands::organize_scan,
            kb_commands::organize_files,
            ai_commands::ai_embed,
            ai_commands::ai_cancel,
            ai_commands::ai_key_set,
            ai_commands::ai_key_delete,
            ai_commands::ai_key_exists,
            kb_commands::kb_rows,
            kb_commands::kb_add_node,
            kb_commands::kb_write_node_file,
            kb_commands::kb_delete,
            kb_commands::kb_count_tab,
            kb_commands::kb_clear_vectors,
            kb_commands::kb_index,
            kb_commands::kb_query,
            kb_commands::kb_pick_files,
            kb_commands::kb_pick_folder,
            kb_commands::kb_add_file,
            kb_commands::kb_open_file,
            kb_commands::kb_skip_file,
            kb_commands::kb_pick_sync_folder,
            kb_commands::kb_sync_scan,
            kb_commands::kb_sync_remove,
            kb_commands::kb_missing,
            kb_commands::kb_unimported,
            kb_commands::kb_reimport,
            kb_commands::kb_clear_vectors_for,
            kb_commands::kb_pull_model,
            kb_commands::kb_open_ollama_site,
            setup::setup_probe,
            setup::ai_text_variant,
            doc_commands::doc_pick,
            doc_commands::doc_from_drop,
            doc_commands::doc_read,
            doc_commands::source_read,
            doc_commands::chat_file_read,
            doc_commands::chat_export_pick,
            doc_commands::chat_export_read,
            commands::chats_import,
            doc_commands::source_open,
            doc_commands::citations_list,
        ])
        .build(tauri::generate_context!());
    match result {
        // 關閉程式前把解鎖分頁還沒寫回的修改寫回
        Ok(app) => app.run(|h, e| {
            if let tauri::RunEvent::Exit = e {
                if let Ok(s) = h.state::<Vault>().0.lock() {
                    if let Err(e) = s.flush_all() {
                        eprintln!("flush locked tabs: {e}");
                    }
                }
            }
        }),
        Err(e) => {
            startup::fatal(&e.to_string());
            std::process::exit(1);
        }
    }
}

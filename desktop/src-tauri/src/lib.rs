mod commands;
mod menu;

use commands::{DirtyState, PendingOpen, ScopeState};
use dockit_core::{
    build_folder_payload, file_name_of, is_allowed_webview_navigation, js_json, read_verified,
    CloseDecision, FilePayload,
};
use std::path::Path;
use tauri::Manager;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

fn dispatch_path(window: &tauri::WebviewWindow, path: &Path) {
    let Some(scope) = window.app_handle().try_state::<ScopeState>() else {
        return;
    };
    let Some(canon) = scope.authorize_path(path) else {
        return;
    };
    let _ = window.unminimize();
    let _ = window.set_focus();
    if canon.is_dir() {
        let payload = build_folder_payload(&canon);
        if let Some(json) = js_json(&payload) {
            let _ = window.eval(format!(
                "window.__dkNative && window.__dkNative.openFolder({json});"
            ));
        }
    } else if canon.is_file() {
        let auth = scope.0.lock().ok().and_then(|g| g.authorize_read(&canon));
        if let Some(Ok(content)) = auth.as_ref().map(read_verified) {
            let payload = FilePayload {
                name: file_name_of(path),
                path: canon.to_string_lossy().into_owned(),
                content,
            };
            if let Some(json) = js_json(&payload) {
                let _ = window.eval(format!(
                    "window.__dkNative && window.__dkNative.openFile({json});"
                ));
            }
        }
    }
}

fn dispatch_action(app: &tauri::AppHandle, id: &str) {
    if let Some(window) = app.get_webview_window("main") {
        if let Some(json_id) = js_json(&id) {
            let _ = window.eval(format!(
                "window.__dkNative && window.__dkNative.action({json_id});"
            ));
        }
    }
}

fn handle_quit_request(app: &tauri::AppHandle) {
    let decision = app
        .try_state::<DirtyState>()
        .map_or(CloseDecision::Allow, |s| s.0.request_close());
    match decision {
        CloseDecision::Allow => app.exit(0),
        CloseDecision::IgnoreWhilePromptOpen => {}
        CloseDecision::Prompt => {
            let handle = app.clone();
            app.dialog()
                .message("未保存の変更があります。保存せずに終了しますか？")
                .title("doc-kit Studio")
                .kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::OkCancelCustom(
                    "破棄して終了".to_string(),
                    "キャンセル".to_string(),
                ))
                .show(move |discard| {
                    if let Some(state) = handle.try_state::<DirtyState>() {
                        state.0.finish_prompt(discard);
                    }
                    if discard {
                        handle.exit(0);
                    }
                });
        }
    }
}

fn handle_close_request(window: &tauri::Window, api: &tauri::CloseRequestApi) {
    let decision = window
        .app_handle()
        .try_state::<DirtyState>()
        .map_or(CloseDecision::Allow, |s| s.0.request_close());
    match decision {
        CloseDecision::Allow => {}
        CloseDecision::IgnoreWhilePromptOpen => {
            api.prevent_close();
        }
        CloseDecision::Prompt => {
            api.prevent_close();
            let handle = window.app_handle().clone();
            let win = window.clone();
            handle
                .dialog()
                .message("未保存の変更があります。保存せずにウィンドウを閉じますか？")
                .title("doc-kit Studio")
                .kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::OkCancelCustom(
                    "破棄して閉じる".to_string(),
                    "キャンセル".to_string(),
                ))
                .show(move |discard| {
                    if let Some(state) = handle.try_state::<DirtyState>() {
                        state.0.finish_prompt(discard);
                    }
                    if discard {
                        let _ = win.close();
                    }
                });
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(PendingOpen::default())
        .manage(ScopeState::default())
        .manage(DirtyState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            // Main-frame navigation guard (iframe isolation is enforced via CSP `frame-src 'none'`).
            tauri::plugin::Builder::<tauri::Wry>::new("nav-guard")
                .on_navigation(|_webview, url| is_allowed_webview_navigation(url.as_str()))
                .build(),
        )
        .setup(|app| {
            let app_menu = menu::build_app_menu(app)?;
            app.set_menu(app_menu)?;
            Ok(())
        })
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            if id == "app-quit" {
                handle_quit_request(app);
            } else {
                dispatch_action(app, id);
            }
        })
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::CloseRequested { api, .. } => {
                handle_close_request(window, api);
            }
            tauri::WindowEvent::DragDrop(ev) => {
                let Some(webview) = window.app_handle().get_webview_window(window.label()) else {
                    return;
                };
                match ev {
                    tauri::DragDropEvent::Enter { .. } => {
                        let _ = webview.eval("window.__dkNative && window.__dkNative.drag(true);");
                    }
                    tauri::DragDropEvent::Leave => {
                        let _ = webview.eval("window.__dkNative && window.__dkNative.drag(false);");
                    }
                    tauri::DragDropEvent::Drop { paths, .. } => {
                        let _ = webview.eval("window.__dkNative && window.__dkNative.drag(false);");
                        if let Some(first) = paths.first() {
                            dispatch_path(&webview, first);
                        }
                    }
                    _ => {}
                }
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_initial_target,
            commands::read_text_file,
            commands::write_text_file,
            commands::search_in_folder,
            commands::pick_open_file,
            commands::pick_open_folder,
            commands::pick_save_file,
            commands::pick_save_html,
            commands::set_dirty_state,
            commands::confirm_discard_unsaved,
        ])
        .build(tauri::generate_context!())
        .expect("error while building doc-kit Studio")
        .run(|app_handle, event| {
            let _ = (&app_handle, &event);
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            if let tauri::RunEvent::Opened { urls } = event {
                for url in urls {
                    if let Ok(path) = url.to_file_path() {
                        if let Some(scope) = app_handle.try_state::<ScopeState>() {
                            scope.authorize_path(&path);
                        }
                        if let Some(pending) = app_handle.try_state::<PendingOpen>() {
                            if let Ok(mut slot) = pending.0.lock() {
                                *slot = Some(path.clone());
                            }
                        }
                        if let Some(window) = app_handle.get_webview_window("main") {
                            dispatch_path(&window, &path);
                        }
                        break;
                    }
                }
            }
        });
}

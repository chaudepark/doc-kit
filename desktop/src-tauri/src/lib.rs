mod commands;
mod menu;

use commands::{DirtyState, ExternalLinkState, ScopeState};
use dockit_core::{
    is_allowed_webview_navigation, js_json, CloseDecision, InitialTarget, ListingCache, OpenQueue,
    OpenRequest,
};
use tauri::Manager;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

/// Ask about unsaved edits before an OS open (drop, Finder / Dock), then open. Asking here,
/// before anything is authorized, matters because opening a folder replaces the current
/// workspace's grant: after a cancel the document the user keeps is still saveable.
fn open_after_confirm(window: tauri::WebviewWindow, request: OpenRequest) {
    let app = window.app_handle().clone();
    let dirty = app
        .try_state::<DirtyState>()
        .is_some_and(|state| state.0.is_dirty());
    if !dirty {
        dispatch_request(window, request, false);
        return;
    }
    let (message, ok_label) = commands::discard_prompt(None);
    app.dialog()
        .message(message)
        .title("doc-kit Studio")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            ok_label.to_string(),
            "キャンセル".to_string(),
        ))
        .show(move |discard| {
            if discard {
                dispatch_request(window, request, true);
            }
        });
}

/// Open `request.path` in the running frontend. `opts.ignored` tells Studio how many other
/// paths came with it unopened; `opts.skipConfirm` that the user already agreed to discard
/// unsaved edits. The folder walk / file read runs on the blocking pool, never on the event
/// loop; a failure is shown to the user.
fn dispatch_request(window: tauri::WebviewWindow, request: OpenRequest, confirmed: bool) {
    tauri::async_runtime::spawn_blocking(move || {
        let opts = format!(
            "{{\"ignored\":{},\"skipConfirm\":{}}}",
            request.ignored, confirmed
        );
        let script = match commands::open_request_target(window.app_handle(), &request) {
            Ok(InitialTarget::Folder(folder)) => js_json(&folder).map(|json| {
                format!("window.__dkNative && window.__dkNative.openFolder({json}, {opts});")
            }),
            Ok(InitialTarget::File(file)) => js_json(&file).map(|json| {
                format!("window.__dkNative && window.__dkNative.openFile({json}, {opts});")
            }),
            Err(message) => js_json(&format!("開けませんでした: {message}"))
                .map(|json| format!("window.__dkNative && window.__dkNative.notice({json});")),
        };
        let _ = window.unminimize();
        let _ = window.set_focus();
        if let Some(script) = script {
            let _ = window.eval(script);
        }
    });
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

pub fn run() {
    tauri::Builder::default()
        .manage(OpenQueue::default())
        .manage(ListingCache::default())
        .manage(ScopeState::default())
        .manage(DirtyState::default())
        .manage(ExternalLinkState::default())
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
                        if let Some(request) = OpenRequest::from_paths(paths.iter().cloned()) {
                            open_after_confirm(webview, request);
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
            commands::open_external_url,
        ])
        .build(tauri::generate_context!())
        .expect("error while building doc-kit Studio")
        .run(handle_run_event);
}

/// macOS hands documents opened from Finder or the Dock to the running app as `Opened`.
/// Before the frontend has asked for its initial target the request waits in [`OpenQueue`];
/// afterwards it is dispatched at once. Never both.
#[cfg(target_os = "macos")]
fn handle_run_event(app: &tauri::AppHandle, event: tauri::RunEvent) {
    let tauri::RunEvent::Opened { urls } = event else {
        return;
    };
    let paths = urls.iter().filter_map(|url| url.to_file_path().ok());
    let Some(request) = OpenRequest::from_paths(paths) else {
        return;
    };
    let Some(queue) = app.try_state::<OpenQueue>() else {
        return;
    };
    if let Some(request) = queue.offer(request) {
        if let Some(window) = app.get_webview_window("main") {
            open_after_confirm(window, request);
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn handle_run_event(_app: &tauri::AppHandle, _event: tauri::RunEvent) {}

mod commands;
mod menu;

use commands::{DirtyState, ExternalLinkState, ScopeState};
use dockit_core::{
    is_allowed_webview_navigation, js_json, CloseDecision, InitialTarget, ListingCache, OpenQueue,
    OpenRequest,
};
use tauri::Manager;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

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

fn dispatch_request(
    window: tauri::WebviewWindow,
    request: OpenRequest,
    user_already_agreed_to_discard_unsaved_edits: bool,
) {
    tauri::async_runtime::spawn_blocking(move || {
        let opts = format!(
            "{{\"ignored\":{},\"skipConfirm\":{}}}",
            request.ignored, user_already_agreed_to_discard_unsaved_edits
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
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let Some(json_id) = js_json(&id) else {
        return;
    };
    let _ = window.eval(format!(
        "window.__dkNative && window.__dkNative.action({json_id});"
    ));
}

fn finish_dirty_prompt(app: &tauri::AppHandle, discard: bool) {
    if let Some(state) = app.try_state::<DirtyState>() {
        state.0.finish_prompt(discard);
    }
}

fn quit_after_prompt(app: &tauri::AppHandle, discard: bool) {
    finish_dirty_prompt(app, discard);
    if discard {
        app.exit(0);
    }
}

fn close_after_prompt(app: &tauri::AppHandle, window: &tauri::Window, discard: bool) {
    finish_dirty_prompt(app, discard);
    if discard {
        let _ = window.close();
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
                .show(move |discard| quit_after_prompt(&handle, discard));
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
                .show(move |discard| close_after_prompt(&handle, &win, discard));
        }
    }
}

fn open_dropped_paths(webview: tauri::WebviewWindow, paths: &[std::path::PathBuf]) {
    let _ = webview.eval("window.__dkNative && window.__dkNative.drag(false);");
    let Some(request) = OpenRequest::from_paths(paths.iter().cloned()) else {
        return;
    };
    open_after_confirm(webview, request);
}

fn handle_drag_drop(window: &tauri::Window, event: &tauri::DragDropEvent) {
    let Some(webview) = window.app_handle().get_webview_window(window.label()) else {
        return;
    };
    match event {
        tauri::DragDropEvent::Enter { .. } => {
            let _ = webview.eval("window.__dkNative && window.__dkNative.drag(true);");
        }
        tauri::DragDropEvent::Leave => {
            let _ = webview.eval("window.__dkNative && window.__dkNative.drag(false);");
        }
        tauri::DragDropEvent::Drop { paths, .. } => open_dropped_paths(webview, paths),
        _ => {}
    }
}

fn main_frame_navigation_guard_beside_csp_frame_src_none() -> tauri::plugin::TauriPlugin<tauri::Wry>
{
    tauri::plugin::Builder::<tauri::Wry>::new("nav-guard")
        .on_navigation(|_webview, url| is_allowed_webview_navigation(url.as_str()))
        .build()
}

pub fn run() {
    tauri::Builder::default()
        .manage(OpenQueue::default())
        .manage(ListingCache::default())
        .manage(ScopeState::default())
        .manage(DirtyState::default())
        .manage(ExternalLinkState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(main_frame_navigation_guard_beside_csp_frame_src_none())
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
            tauri::WindowEvent::DragDrop(ev) => handle_drag_drop(window, ev),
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
    let Some(request_to_open_now) = queue.offer(request) else {
        return;
    };
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    open_after_confirm(window, request_to_open_now);
}

#[cfg(not(target_os = "macos"))]
fn handle_run_event(_app: &tauri::AppHandle, _event: tauri::RunEvent) {}

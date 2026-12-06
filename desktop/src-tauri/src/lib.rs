mod commands;
mod fs_ops;
mod menu;

use fs_ops::{build_folder_payload, file_name_of, js_json, FilePayload};
use std::fs;
use std::path::Path;
use tauri::Manager;

fn dispatch_path(window: &tauri::WebviewWindow, path: &Path) {
    if path.is_dir() {
        let payload = build_folder_payload(path);
        if let Some(json) = js_json(&payload) {
            let _ = window.eval(format!(
                "window.__dkNative && window.__dkNative.openFolder({json});"
            ));
        }
    } else if path.is_file() {
        if let Ok(content) = fs::read_to_string(path) {
            let payload = FilePayload {
                name: file_name_of(path),
                path: path.to_string_lossy().into_owned(),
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let app_menu = menu::build_app_menu(app)?;
            app.set_menu(app_menu)?;
            Ok(())
        })
        .on_menu_event(|app, event| {
            dispatch_action(app, event.id().as_ref());
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(ev) = event {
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
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_initial_target,
            commands::read_text_file,
            commands::write_text_file,
            commands::open_folder_path,
            commands::search_in_folder,
            commands::pick_open_file,
            commands::pick_open_folder,
            commands::pick_save_file,
            commands::pick_save_html,
        ])
        .build(tauri::generate_context!())
        .expect("error while building doc-kit Studio")
        .run(|app_handle, event| {
            let _ = (&app_handle, &event);
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            if let tauri::RunEvent::Opened { urls } = event {
                if let Some(window) = app_handle.get_webview_window("main") {
                    for url in urls {
                        if let Ok(path) = url.to_file_path() {
                            dispatch_path(&window, &path);
                            break;
                        }
                    }
                }
            }
        });
}

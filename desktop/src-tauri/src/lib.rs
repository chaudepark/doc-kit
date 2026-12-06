use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

#[derive(Serialize)]
struct FilePayload {
    name: String,
    path: String,
    content: String,
}

#[derive(Serialize)]
struct SavedFile {
    name: String,
    path: String,
}

#[derive(Serialize)]
struct FileEntry {
    name: String,
    path: String,
}

#[derive(Serialize)]
struct FolderPayload {
    name: String,
    files: Vec<FileEntry>,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum InitialTarget {
    File(FilePayload),
    Folder(FolderPayload),
}

fn file_name_of(p: &Path) -> String {
    p.file_name().map_or_else(
        || "untitled.md".to_string(),
        |s| s.to_string_lossy().into_owned(),
    )
}

fn collect_md(root: &Path, dir: &Path, out: &mut Vec<FileEntry>) {
    if out.len() >= 300 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut paths: Vec<PathBuf> = entries.filter_map(|e| e.ok().map(|x| x.path())).collect();
    paths.sort();
    for p in paths {
        if out.len() >= 300 {
            break;
        }
        let fname = p.file_name().and_then(|s| s.to_str()).unwrap_or("");
        if fname.starts_with('.') || matches!(fname, "node_modules" | "target" | "dist") {
            continue;
        }
        if p.is_dir() {
            collect_md(root, &p, out);
        } else if matches!(
            p.extension()
                .and_then(|s| s.to_str())
                .map(str::to_ascii_lowercase)
                .as_deref(),
            Some("md" | "markdown")
        ) {
            let rel = p
                .strip_prefix(root)
                .unwrap_or(&p)
                .to_string_lossy()
                .replace('\\', "/");
            out.push(FileEntry {
                name: rel,
                path: p.to_string_lossy().into_owned(),
            });
        }
    }
}

fn build_folder_payload(root: &Path) -> FolderPayload {
    let mut files = Vec::new();
    collect_md(root, root, &mut files);
    FolderPayload {
        name: file_name_of(root),
        files,
    }
}

fn js_json<T: Serialize>(value: &T) -> Option<String> {
    serde_json::to_string(value).ok().map(|s| {
        s.replace('\u{2028}', "\\u2028")
            .replace('\u{2029}', "\\u2029")
    })
}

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

#[tauri::command]
fn get_initial_target() -> Option<InitialTarget> {
    let arg = std::env::args().nth(1)?;
    let p = PathBuf::from(arg);
    if p.is_dir() {
        return Some(InitialTarget::Folder(build_folder_payload(&p)));
    }
    if p.is_file() {
        let content = fs::read_to_string(&p).ok()?;
        return Some(InitialTarget::File(FilePayload {
            name: file_name_of(&p),
            path: p.to_string_lossy().into_owned(),
            content,
        }));
    }
    None
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    fs::read_to_string(&path).map_err(|e| e.to_string())
}

#[tauri::command]
fn write_text_file(path: String, content: String) -> Result<(), String> {
    fs::write(&path, content).map_err(|e| e.to_string())
}

#[tauri::command]
async fn pick_open_file(app: tauri::AppHandle) -> Result<Option<FilePayload>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter(
                "Markdown & Confluence",
                &["md", "markdown", "txt", "html", "htm", "xml"],
            )
            .blocking_pick_file()
    })
    .await
    .map_err(|e| e.to_string())?;

    let Some(fp) = picked else {
        return Ok(None);
    };
    let path = fp.into_path().map_err(|e| e.to_string())?;
    let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    Ok(Some(FilePayload {
        name: file_name_of(&path),
        path: path.to_string_lossy().into_owned(),
        content,
    }))
}

#[tauri::command]
async fn pick_open_folder(app: tauri::AppHandle) -> Result<Option<FolderPayload>, String> {
    let picked =
        tauri::async_runtime::spawn_blocking(move || app.dialog().file().blocking_pick_folder())
            .await
            .map_err(|e| e.to_string())?;

    let Some(fp) = picked else {
        return Ok(None);
    };
    let root = fp.into_path().map_err(|e| e.to_string())?;
    Ok(Some(build_folder_payload(&root)))
}

#[tauri::command]
async fn pick_save_file(
    app: tauri::AppHandle,
    default_name: String,
    content: String,
) -> Result<Option<SavedFile>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_file_name(&default_name)
            .add_filter("Markdown", &["md", "markdown"])
            .blocking_save_file()
    })
    .await
    .map_err(|e| e.to_string())?;

    let Some(fp) = picked else {
        return Ok(None);
    };
    let path = fp.into_path().map_err(|e| e.to_string())?;
    fs::write(&path, content).map_err(|e| e.to_string())?;
    Ok(Some(SavedFile {
        name: file_name_of(&path),
        path: path.to_string_lossy().into_owned(),
    }))
}

#[tauri::command]
async fn pick_save_html(
    app: tauri::AppHandle,
    default_name: String,
    content: String,
) -> Result<Option<SavedFile>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_file_name(&default_name)
            .add_filter("HTML Document", &["html", "htm"])
            .blocking_save_file()
    })
    .await
    .map_err(|e| e.to_string())?;

    let Some(fp) = picked else {
        return Ok(None);
    };
    let path = fp.into_path().map_err(|e| e.to_string())?;
    fs::write(&path, content).map_err(|e| e.to_string())?;
    Ok(Some(SavedFile {
        name: file_name_of(&path),
        path: path.to_string_lossy().into_owned(),
    }))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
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
            get_initial_target,
            read_text_file,
            write_text_file,
            pick_open_file,
            pick_open_folder,
            pick_save_file,
            pick_save_html,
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

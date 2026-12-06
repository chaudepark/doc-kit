use dockit_core::{
    build_folder_payload, file_name_of, search_folder, FilePayload, FolderPayload, InitialTarget,
    SavedFile, SearchHit,
};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri_plugin_dialog::DialogExt;

/// Holds a folder or file path received via macOS Dock drop (`RunEvent::Opened`)
/// before the `WebView` frontend has finished booting.
#[derive(Default)]
pub struct PendingOpen(pub Mutex<Option<PathBuf>>);

fn target_from_path(p: &PathBuf) -> Option<InitialTarget> {
    if p.is_dir() {
        return Some(InitialTarget::Folder(build_folder_payload(p)));
    }
    if p.is_file() {
        let content = fs::read_to_string(p).ok()?;
        return Some(InitialTarget::File(FilePayload {
            name: file_name_of(p),
            path: p.to_string_lossy().into_owned(),
            content,
        }));
    }
    None
}

#[tauri::command]
pub fn get_initial_target(pending: tauri::State<'_, PendingOpen>) -> Option<InitialTarget> {
    if let Ok(mut slot) = pending.0.lock() {
        if let Some(p) = slot.take() {
            if let Some(target) = target_from_path(&p) {
                return Some(target);
            }
        }
    }
    let arg = std::env::args().nth(1)?;
    target_from_path(&PathBuf::from(arg))
}

#[tauri::command]
pub fn read_text_file(path: String) -> Result<String, String> {
    fs::read_to_string(&path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn write_text_file(path: String, content: String) -> Result<(), String> {
    fs::write(&path, content).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_folder_path(path: String) -> Result<FolderPayload, String> {
    let p = PathBuf::from(&path);
    if !p.is_dir() {
        return Err("Not a directory".to_string());
    }
    Ok(build_folder_payload(&p))
}

#[tauri::command]
pub fn search_in_folder(root: String, query: String) -> Vec<SearchHit> {
    search_folder(&PathBuf::from(root), &query)
}

#[tauri::command]
pub async fn pick_open_file(app: tauri::AppHandle) -> Result<Option<FilePayload>, String> {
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
pub async fn pick_open_folder(app: tauri::AppHandle) -> Result<Option<FolderPayload>, String> {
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
pub async fn pick_save_file(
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
pub async fn pick_save_html(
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

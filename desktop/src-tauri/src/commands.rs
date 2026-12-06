use dockit_core::{
    build_folder_payload, file_name_of, search_folder, AuthorizedScope, FilePayload, FolderPayload,
    InitialTarget, SavedFile, SearchHit,
};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri_plugin_dialog::DialogExt;

/// Holds a folder or file path received via macOS Dock drop (`RunEvent::Opened`)
/// before the `WebView` frontend has finished booting.
#[derive(Default)]
pub struct PendingOpen(pub Mutex<Option<PathBuf>>);

/// Least-privilege filesystem allowlist managed by the Rust backend.
/// Only paths explicitly granted by the user via OS dialogs, OS drag-and-drop,
/// macOS Dock drops, or CLI args are authorized for read/write/search.
#[derive(Default)]
pub struct ScopeState(pub Mutex<AuthorizedScope>);

impl ScopeState {
    pub fn authorize_path(&self, path: &Path) {
        if let Ok(mut guard) = self.0.lock() {
            if path.is_dir() {
                guard.allow_dir(path);
            } else {
                guard.allow_file(path);
            }
        }
    }
}

fn target_from_path(p: &Path, scope: &ScopeState) -> Option<InitialTarget> {
    if p.is_dir() {
        scope.authorize_path(p);
        return Some(InitialTarget::Folder(build_folder_payload(p)));
    }
    if p.is_file() {
        let content = fs::read_to_string(p).ok()?;
        scope.authorize_path(p);
        return Some(InitialTarget::File(FilePayload {
            name: file_name_of(p),
            path: p.to_string_lossy().into_owned(),
            content,
        }));
    }
    None
}

#[tauri::command]
pub fn get_initial_target(
    pending: tauri::State<'_, PendingOpen>,
    scope: tauri::State<'_, ScopeState>,
) -> Option<InitialTarget> {
    if let Ok(mut slot) = pending.0.lock() {
        if let Some(p) = slot.take() {
            if let Some(target) = target_from_path(&p, &scope) {
                return Some(target);
            }
        }
    }
    let arg = std::env::args().nth(1)?;
    target_from_path(&PathBuf::from(arg), &scope)
}

#[tauri::command]
pub fn read_text_file(path: String, scope: tauri::State<'_, ScopeState>) -> Result<String, String> {
    let p = PathBuf::from(&path);
    let allowed = scope
        .0
        .lock()
        .is_ok_and(|guard| guard.is_file_allowed_read(&p));
    if !allowed {
        return Err("Access denied: file is outside authorized workspace".to_string());
    }
    fs::read_to_string(&p).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn write_text_file(
    path: String,
    content: String,
    scope: tauri::State<'_, ScopeState>,
) -> Result<(), String> {
    let p = PathBuf::from(&path);
    let allowed = scope
        .0
        .lock()
        .is_ok_and(|guard| guard.is_file_allowed_write(&p));
    if !allowed {
        return Err("Access denied: path is outside authorized workspace".to_string());
    }
    fs::write(&p, content).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn search_in_folder(
    root: String,
    query: String,
    scope: tauri::State<'_, ScopeState>,
) -> Vec<SearchHit> {
    let p = PathBuf::from(&root);
    let allowed = scope.0.lock().is_ok_and(|guard| guard.is_dir_allowed(&p));
    if !allowed {
        return Vec::new();
    }
    search_folder(&p, &query)
}

#[tauri::command]
pub async fn pick_open_file(
    app: tauri::AppHandle,
    scope: tauri::State<'_, ScopeState>,
) -> Result<Option<FilePayload>, String> {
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
    scope.authorize_path(&path);
    Ok(Some(FilePayload {
        name: file_name_of(&path),
        path: path.to_string_lossy().into_owned(),
        content,
    }))
}

#[tauri::command]
pub async fn pick_open_folder(
    app: tauri::AppHandle,
    scope: tauri::State<'_, ScopeState>,
) -> Result<Option<FolderPayload>, String> {
    let picked =
        tauri::async_runtime::spawn_blocking(move || app.dialog().file().blocking_pick_folder())
            .await
            .map_err(|e| e.to_string())?;

    let Some(fp) = picked else {
        return Ok(None);
    };
    let root = fp.into_path().map_err(|e| e.to_string())?;
    scope.authorize_path(&root);
    Ok(Some(build_folder_payload(&root)))
}

#[tauri::command]
pub async fn pick_save_file(
    app: tauri::AppHandle,
    scope: tauri::State<'_, ScopeState>,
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
    scope.authorize_path(&path);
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

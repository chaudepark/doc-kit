use dockit_core::{
    build_folder_payload, file_name_of, initial_target_from_path, launch_request_from_args,
    read_verified, search_folder, write_explicit_atomic, write_verified, AuthorizedScope,
    DirtyGuard, FilePayload, FolderPayload, InitialOpen, InitialTarget, OpenQueue, SavedFile,
    SearchHit,
};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

/// Tracks whether the active `WebView` document has unsaved edits for native close/quit guards.
#[derive(Default)]
pub struct DirtyState(pub DirtyGuard);

/// Least-privilege filesystem allowlist managed by the Rust backend.
/// Only paths explicitly granted by the user via OS dialogs, OS drag-and-drop,
/// macOS Dock drops, or CLI args are authorized for read/write/search.
#[derive(Default)]
pub struct ScopeState(pub Mutex<AuthorizedScope>);

impl ScopeState {
    pub fn authorize_path(&self, path: &Path) -> Option<PathBuf> {
        self.0.lock().ok()?.allow_path(path)
    }
}

fn target_from_path(p: &Path, scope: &ScopeState) -> Option<InitialTarget> {
    let mut guard = scope.0.lock().ok()?;
    initial_target_from_path(p, &mut guard)
}

/// The frontend asks once it has booted: a path the OS sent before then (macOS Dock /
/// Finder "Open With"), else the launch argument. From here on [`OpenQueue`] hands later
/// requests straight to the `WebView`, so none is handled twice.
#[tauri::command]
pub fn get_initial_target(
    queue: tauri::State<'_, OpenQueue>,
    scope: tauri::State<'_, ScopeState>,
) -> Option<InitialOpen> {
    let pending = queue.take_on_ready();
    let launch = launch_request_from_args(std::env::args_os());
    pending.into_iter().chain(launch).find_map(|request| {
        target_from_path(&request.path, &scope).map(|target| InitialOpen {
            target,
            ignored: request.ignored,
        })
    })
}

#[tauri::command]
pub fn read_text_file(path: String, scope: tauri::State<'_, ScopeState>) -> Result<String, String> {
    let p = PathBuf::from(&path);
    let auth = scope
        .0
        .lock()
        .ok()
        .and_then(|guard| guard.authorize_read(&p))
        .ok_or_else(|| "Access denied: file is outside authorized workspace".to_string())?;
    read_verified(&auth).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn write_text_file(
    path: String,
    content: String,
    scope: tauri::State<'_, ScopeState>,
) -> Result<(), String> {
    let p = PathBuf::from(&path);
    let auth = scope
        .0
        .lock()
        .ok()
        .and_then(|guard| guard.authorize_write(&p))
        .ok_or_else(|| "Access denied: path is outside authorized workspace".to_string())?;
    tauri::async_runtime::spawn_blocking(move || write_verified(&auth, &content))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn search_in_folder(
    root: String,
    query: String,
    scope: tauri::State<'_, ScopeState>,
) -> Vec<SearchHit> {
    let p = PathBuf::from(&root);
    let Some(auth) = scope
        .0
        .lock()
        .ok()
        .and_then(|guard| guard.authorize_dir(&p))
    else {
        return Vec::new();
    };
    search_folder(auth.as_path(), &query)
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
    let canon = scope
        .authorize_path(&path)
        .ok_or_else(|| "Access denied: unable to authorize selected file".to_string())?;
    let auth = scope
        .0
        .lock()
        .ok()
        .and_then(|guard| guard.authorize_read(&canon))
        .ok_or_else(|| "Access denied: file is outside authorized workspace".to_string())?;
    let content = read_verified(&auth).map_err(|e| e.to_string())?;
    Ok(Some(FilePayload {
        name: file_name_of(&path),
        path: canon.to_string_lossy().into_owned(),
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
    let canon = scope
        .authorize_path(&root)
        .ok_or_else(|| "Access denied: unable to authorize selected folder".to_string())?;
    Ok(Some(build_folder_payload(&canon)))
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
    let canon = scope
        .authorize_path(&path)
        .ok_or_else(|| "Access denied: unable to authorize save path".to_string())?;
    let auth = scope
        .0
        .lock()
        .ok()
        .and_then(|guard| guard.authorize_write(&canon))
        .ok_or_else(|| "Access denied: path is outside authorized workspace".to_string())?;
    tauri::async_runtime::spawn_blocking(move || write_verified(&auth, &content))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    let saved_canon = scope.authorize_path(&path).unwrap_or(canon);
    Ok(Some(SavedFile {
        name: file_name_of(&path),
        path: saved_canon.to_string_lossy().into_owned(),
    }))
}

#[tauri::command]
pub fn set_dirty_state(dirty: bool, state: tauri::State<'_, DirtyState>) {
    state.0.set_dirty(dirty);
}

#[tauri::command]
pub async fn confirm_discard_unsaved(
    app: tauri::AppHandle,
    kind: Option<String>,
) -> Result<bool, String> {
    let (message, ok_label) = match kind.as_deref() {
        Some("replace") => (
            "未保存の変更があります。現在の内容を置き換えますか？",
            "置き換える",
        ),
        _ => (
            "未保存の変更があります。破棄して続けますか？",
            "破棄して続ける",
        ),
    };
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .message(message)
            .title("doc-kit Studio")
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(
                ok_label.to_string(),
                "キャンセル".to_string(),
            ))
            .blocking_show()
    })
    .await
    .map_err(|e| e.to_string())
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
    let write_path = path.clone();
    tauri::async_runtime::spawn_blocking(move || write_explicit_atomic(&write_path, &content))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    Ok(Some(SavedFile {
        name: file_name_of(&path),
        path: path.to_string_lossy().into_owned(),
    }))
}

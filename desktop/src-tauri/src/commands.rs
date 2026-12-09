use dockit_core::{
    build_folder_payload, check_external_url, file_name_of, is_refused_root,
    launch_request_from_args, list_markdown, open_target, read_verified, search_files,
    write_explicit_atomic, write_verified, AuthorizedScope, DirtyGuard, FileEntry, FilePayload,
    FolderPayload, InitialOpen, InitialTarget, ListingCache, OpenQueue, OpenRequest, PromptGate,
    ScopeError, SearchHit, SearchLimits, WalkLimits, EXTERNAL_LINK_CANCEL, EXTERNAL_LINK_OPEN,
    EXTERNAL_LINK_TITLE,
};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;
use tauri::Manager;
use tauri_plugin_dialog::{
    DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult,
};

/// Tracks whether the active `WebView` document has unsaved edits for native close/quit guards.
#[derive(Default)]
pub struct DirtyState(pub DirtyGuard);

/// One external-link confirmation at a time, so a page cannot stack dialogs (#109).
#[derive(Default)]
pub struct ExternalLinkState(pub PromptGate);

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

/// Run filesystem work on Tauri's blocking pool: never on the main thread (which would freeze
/// the window) nor on an async worker.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| e.to_string())
}

/// Authorize a path the OS handed over (launch argument, Finder / Dock open, drop) and build
/// its payload, keeping a folder's listing for project search. Blocking: call it from
/// [`blocking`] or `spawn_blocking`.
pub fn open_request_target(
    app: &tauri::AppHandle,
    request: &OpenRequest,
) -> Result<InitialTarget, String> {
    let scope = app.state::<ScopeState>();
    let target = open_target(&scope.0, &request.path)
        .map_err(|e| format!("{}: {e}", request.path.display()))?;
    if let InitialTarget::Folder(ref folder) = target {
        app.state::<ListingCache>()
            .store(Path::new(&folder.root), &folder.files, Instant::now());
    }
    Ok(target)
}

/// The frontend asks once it has booted: a path the OS sent before then (macOS Dock /
/// Finder "Open With"), else the launch argument. From here on [`OpenQueue`] hands later
/// requests straight to the `WebView`, so none is handled twice.
#[tauri::command]
pub async fn get_initial_target(app: tauri::AppHandle) -> Result<Option<InitialOpen>, String> {
    blocking(move || {
        let pending = app.state::<OpenQueue>().take_on_ready();
        let launch = launch_request_from_args(std::env::args_os());
        let mut first_error = None;
        for request in pending.into_iter().chain(launch) {
            match open_request_target(&app, &request) {
                Ok(target) => {
                    return Ok(Some(InitialOpen {
                        target,
                        ignored: request.ignored,
                    }))
                }
                Err(err) => {
                    first_error.get_or_insert(err);
                }
            }
        }
        first_error.map_or(Ok(None), Err)
    })
    .await?
}

#[tauri::command]
pub async fn read_text_file(
    path: String,
    scope: tauri::State<'_, ScopeState>,
) -> Result<String, String> {
    let p = PathBuf::from(&path);
    let auth = scope
        .0
        .lock()
        .ok()
        .and_then(|guard| guard.authorize_read(&p))
        .ok_or_else(|| "Access denied: file is outside authorized workspace".to_string())?;
    blocking(move || read_verified(&auth))
        .await?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn write_text_file(
    path: String,
    content: String,
    scope: tauri::State<'_, ScopeState>,
    listing: tauri::State<'_, ListingCache>,
) -> Result<(), String> {
    let p = PathBuf::from(&path);
    let auth = scope
        .0
        .lock()
        .ok()
        .and_then(|guard| guard.authorize_write(&p))
        .ok_or_else(|| "Access denied: path is outside authorized workspace".to_string())?;
    blocking(move || write_verified(&auth, &content))
        .await?
        .map_err(|e| e.to_string())?;
    listing.clear();
    Ok(())
}

/// Search the authorized folder `root`. The folder listing is reused for [`dockit_core::LISTING_TTL`]
/// so each keystroke reads files but does not walk the tree again; both are bounded.
#[tauri::command]
pub async fn search_in_folder(
    root: String,
    query: String,
    scope: tauri::State<'_, ScopeState>,
    listing: tauri::State<'_, ListingCache>,
) -> Result<Vec<SearchHit>, String> {
    let p = PathBuf::from(&root);
    let auth = scope
        .0
        .lock()
        .ok()
        .and_then(|guard| guard.authorize_dir(&p))
        .ok_or_else(|| ScopeError::AccessDenied.to_string())?;
    if query.trim().is_empty() {
        return Ok(Vec::new());
    }
    let root = auth.into_path_buf();
    let files = if let Some(files) = listing.fresh(&root, Instant::now()) {
        files
    } else {
        let walk_root = root.clone();
        let (files, _) = blocking(move || list_markdown(&walk_root, WalkLimits::default())).await?;
        listing.store(&root, &files, Instant::now());
        files
    };
    blocking(move || search_files(&files, &query, SearchLimits::default())).await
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
    let content = blocking(move || read_verified(&auth))
        .await?
        .map_err(|e| e.to_string())?;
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
    listing: tauri::State<'_, ListingCache>,
) -> Result<Option<FolderPayload>, String> {
    let picked =
        tauri::async_runtime::spawn_blocking(move || app.dialog().file().blocking_pick_folder())
            .await
            .map_err(|e| e.to_string())?;

    let Some(fp) = picked else {
        return Ok(None);
    };
    let root = fp.into_path().map_err(|e| e.to_string())?;
    let canon = scope.authorize_path(&root).ok_or_else(|| {
        if is_refused_root(&root) {
            ScopeError::RefusedRoot.to_string()
        } else {
            "Access denied: unable to authorize selected folder".to_string()
        }
    })?;
    let folder = blocking(move || build_folder_payload(&canon)).await?;
    listing.store(Path::new(&folder.root), &folder.files, Instant::now());
    Ok(Some(folder))
}

#[tauri::command]
pub async fn pick_save_file(
    app: tauri::AppHandle,
    scope: tauri::State<'_, ScopeState>,
    listing: tauri::State<'_, ListingCache>,
    default_name: String,
    content: String,
) -> Result<Option<FileEntry>, String> {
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
    blocking(move || write_verified(&auth, &content))
        .await?
        .map_err(|e| e.to_string())?;
    listing.clear();
    let saved_canon = scope.authorize_path(&path).unwrap_or(canon);
    Ok(Some(FileEntry {
        name: file_name_of(&path),
        path: saved_canon.to_string_lossy().into_owned(),
    }))
}

#[tauri::command]
pub fn set_dirty_state(dirty: bool, state: tauri::State<'_, DirtyState>) {
    state.0.set_dirty(dirty);
}

/// The unsaved-changes question (message, confirm label), shared by Studio's own prompt and
/// the one asked before an OS open.
pub fn discard_prompt(kind: Option<&str>) -> (&'static str, &'static str) {
    match kind {
        Some("replace") => (
            "未保存の変更があります。現在の内容を置き換えますか？",
            "置き換える",
        ),
        _ => (
            "未保存の変更があります。破棄して続けますか？",
            "破棄して続ける",
        ),
    }
}

#[tauri::command]
pub async fn confirm_discard_unsaved(
    app: tauri::AppHandle,
    kind: Option<String>,
) -> Result<bool, String> {
    let (message, ok_label) = discard_prompt(kind.as_deref());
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
) -> Result<Option<FileEntry>, String> {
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
    Ok(Some(FileEntry {
        name: file_name_of(&path),
        path: path.to_string_lossy().into_owned(),
    }))
}

/// Open an http(s) link from the preview in the OS default browser (#109). The `WebView` is not
/// trusted: the URL is checked here ([`check_external_url`]), one confirmation may be open at a
/// time, the dialog shows the whole checked URL in ASCII form, and only the answer 「開く」 opens
/// exactly that URL. `Ok(true)` opened, `Ok(false)` cancelled, `Err` refused or failed (a toast).
#[tauri::command]
pub async fn open_external_url(
    app: tauri::AppHandle,
    url: String,
    links: tauri::State<'_, ExternalLinkState>,
) -> Result<bool, String> {
    let url = check_external_url(&url).map_err(|e| e.to_string())?;
    let ticket = links
        .0
        .try_begin()
        .ok_or_else(|| "別の外部リンクを確認しています".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let _one_at_a_time = ticket;
        // キャンセル is the first button, so it is the default (Return) on every OS; an answer
        // other than the exact 「開く」 (Escape, closing the window) opens nothing.
        let answer = app
            .dialog()
            .message(url.prompt_message())
            .title(EXTERNAL_LINK_TITLE)
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(
                EXTERNAL_LINK_CANCEL.to_string(),
                EXTERNAL_LINK_OPEN.to_string(),
            ))
            .blocking_show_with_result();
        let MessageDialogResult::Custom(label) = answer else {
            return Ok(false);
        };
        if label == EXTERNAL_LINK_OPEN {
            // The opener hands the URL to the OS (ShellExecuteW / `open` / `xdg-open`), no shell
            tauri_plugin_opener::open_url(url.as_str(), None::<&str>)
                .map(|()| true)
                .map_err(|e| format!("ブラウザを開けませんでした: {e}"))
        } else {
            Ok(false)
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

use crate::menu::{app_name, build_app_menu};
use dockit_core::{
    build_folder_payload, check_external_url, file_name_of, is_refused_root,
    launch_request_from_args, list_markdown, open_target, read_verified, search_files,
    write_explicit_atomic, write_verified, AuthorizedScope, DirtyGuard, ExternalUrl, FileEntry,
    FilePayload, FolderPayload, InitialOpen, InitialTarget, Language, LanguageSetting,
    ListingCache, OpenQueue, OpenRequest, PromptGate, ScopeError, SearchHit, SearchLimits,
    WalkLimits,
};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;
use tauri::Manager;
use tauri_plugin_dialog::{
    DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult,
};

#[derive(Default)]
pub struct DirtyState(pub DirtyGuard);

#[derive(Default)]
pub struct ExternalLinkState(pub PromptGate);

#[derive(Default)]
pub struct ScopeState(pub Mutex<AuthorizedScope>);

impl ScopeState {
    pub fn authorize_path(&self, path: &Path) -> Option<PathBuf> {
        self.0.lock().ok()?.allow_path(path)
    }
}

pub fn language(app: &tauri::AppHandle) -> Language {
    app.try_state::<LanguageSetting>()
        .map_or_else(Language::default, |setting| setting.get())
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| e.to_string())
}

pub fn open_request_target(
    app: &tauri::AppHandle,
    request: &OpenRequest,
) -> Result<InitialTarget, String> {
    let scope = app.state::<ScopeState>();
    let lang = language(app);
    let target = open_target(&scope.0, &request.path)
        .map_err(|e| format!("{}: {}", request.path.display(), e.message(lang)))?;
    if let InitialTarget::Folder(ref folder) = target {
        app.state::<ListingCache>()
            .store(Path::new(&folder.root), &folder.files, Instant::now());
    }
    Ok(target)
}

#[tauri::command]
pub async fn get_initial_target(app: tauri::AppHandle) -> Result<Option<InitialOpen>, String> {
    blocking(move || {
        let held_os_open = app.state::<OpenQueue>().take_on_ready();
        let launch = launch_request_from_args(std::env::args_os());
        open_the_first_openable_request(&app, held_os_open.into_iter().chain(launch))
    })
    .await?
}

fn open_the_first_openable_request(
    app: &tauri::AppHandle,
    requests: impl IntoIterator<Item = OpenRequest>,
) -> Result<Option<InitialOpen>, String> {
    let mut errors_in_order = Vec::new();
    for request in requests {
        match open_request_target(app, &request) {
            Ok(target) => {
                return Ok(Some(InitialOpen {
                    target,
                    ignored: request.ignored,
                }))
            }
            Err(err) => errors_in_order.push(err),
        }
    }
    errors_in_order.into_iter().next().map_or(Ok(None), Err)
}

#[tauri::command]
pub async fn read_text_file(
    path: String,
    scope: tauri::State<'_, ScopeState>,
    setting: tauri::State<'_, LanguageSetting>,
) -> Result<String, String> {
    let lang = setting.get();
    let p = PathBuf::from(&path);
    let auth = scope
        .0
        .lock()
        .ok()
        .and_then(|guard| guard.authorize_read(&p))
        .ok_or_else(|| lang.text("desktop.error.file-outside-workspace"))?;
    blocking(move || read_verified(&auth))
        .await?
        .map_err(|e| e.message(lang))
}

#[tauri::command]
pub async fn write_text_file(
    path: String,
    content: String,
    scope: tauri::State<'_, ScopeState>,
    listing: tauri::State<'_, ListingCache>,
    setting: tauri::State<'_, LanguageSetting>,
) -> Result<(), String> {
    let lang = setting.get();
    let p = PathBuf::from(&path);
    let auth = scope
        .0
        .lock()
        .ok()
        .and_then(|guard| guard.authorize_write(&p))
        .ok_or_else(|| lang.text("desktop.error.path-outside-workspace"))?;
    blocking(move || write_verified(&auth, &content))
        .await?
        .map_err(|e| e.message(lang))?;
    listing.clear();
    Ok(())
}

#[tauri::command]
pub async fn search_in_folder(
    root: String,
    query: String,
    scope: tauri::State<'_, ScopeState>,
    listing: tauri::State<'_, ListingCache>,
    setting: tauri::State<'_, LanguageSetting>,
) -> Result<Vec<SearchHit>, String> {
    let p = PathBuf::from(&root);
    let auth = scope
        .0
        .lock()
        .ok()
        .and_then(|guard| guard.authorize_dir(&p))
        .ok_or_else(|| ScopeError::AccessDenied.message(setting.get()))?;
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
    let lang = language(&app);
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter("Markdown", &["md", "markdown", "txt"])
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
        .ok_or_else(|| lang.text("desktop.error.unauthorized-file"))?;
    let auth = scope
        .0
        .lock()
        .ok()
        .and_then(|guard| guard.authorize_read(&canon))
        .ok_or_else(|| lang.text("desktop.error.file-outside-workspace"))?;
    let content = blocking(move || read_verified(&auth))
        .await?
        .map_err(|e| e.message(lang))?;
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
    let lang = language(&app);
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
            ScopeError::RefusedRoot.message(lang)
        } else {
            lang.text("desktop.error.unauthorized-folder")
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
    let lang = language(&app);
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
        .ok_or_else(|| lang.text("desktop.error.unauthorized-save-path"))?;
    let auth = scope
        .0
        .lock()
        .ok()
        .and_then(|guard| guard.authorize_write(&canon))
        .ok_or_else(|| lang.text("desktop.error.path-outside-workspace"))?;
    blocking(move || write_verified(&auth, &content))
        .await?
        .map_err(|e| e.message(lang))?;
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

pub fn discard_prompt(lang: Language, kind: Option<&str>) -> (String, String) {
    let (message, confirm) = match kind {
        Some("replace") => (
            "desktop.dialog.replace.message",
            "desktop.dialog.replace.confirm",
        ),
        _ => (
            "desktop.dialog.discard.message",
            "desktop.dialog.discard.confirm",
        ),
    };
    (lang.text(message), lang.text(confirm))
}

pub fn show_unsaved_changes_dialog(
    app: &tauri::AppHandle,
    message: String,
    confirm: String,
) -> tauri_plugin_dialog::MessageDialogBuilder<tauri::Wry> {
    let lang = language(app);
    app.dialog()
        .message(message)
        .title(app_name(app))
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            confirm,
            lang.text("desktop.dialog.cancel"),
        ))
}

#[tauri::command]
pub async fn confirm_discard_unsaved(
    app: tauri::AppHandle,
    kind: Option<String>,
) -> Result<bool, String> {
    let (message, ok_label) = discard_prompt(language(&app), kind.as_deref());
    tauri::async_runtime::spawn_blocking(move || {
        show_unsaved_changes_dialog(&app, message, ok_label).blocking_show()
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
    let filter = language(&app).text("desktop.dialog.filter.html");
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_file_name(&default_name)
            .add_filter(filter, &["html", "htm"])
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

fn open_in_browser(url: &ExternalUrl, lang: Language) -> Result<bool, String> {
    tauri_plugin_opener::open_url(url.as_str(), None::<&str>)
        .map(|()| true)
        .map_err(|e| {
            lang.fill(
                "desktop.error.browser-failed",
                &[("reason", &e.to_string())],
            )
        })
}

#[tauri::command]
pub async fn open_external_url(
    app: tauri::AppHandle,
    url: String,
    links: tauri::State<'_, ExternalLinkState>,
) -> Result<bool, String> {
    let lang = language(&app);
    let url = check_external_url(&url).map_err(|e| e.message(lang))?;
    let ticket = links
        .0
        .try_begin()
        .ok_or_else(|| lang.text("desktop.error.link-busy"))?;
    let open_label = lang.text("desktop.dialog.external.open");
    tauri::async_runtime::spawn_blocking(move || {
        let _one_at_a_time = ticket;
        let answer = app
            .dialog()
            .message(url.prompt_message(lang))
            .title(lang.text("desktop.dialog.external.title"))
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(
                lang.text("desktop.dialog.cancel"),
                open_label.clone(),
            ))
            .blocking_show_with_result();
        let MessageDialogResult::Custom(label) = answer else {
            return Ok(false);
        };
        if label == open_label {
            open_in_browser(&url, lang)
        } else {
            Ok(false)
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn set_language(
    app: tauri::AppHandle,
    lang: String,
    setting: tauri::State<'_, LanguageSetting>,
) -> Result<(), String> {
    let language = Language::named(&lang);
    if setting.get() == language {
        return Ok(());
    }
    setting.set(language);
    let menu = build_app_menu(&app, language).map_err(|e| e.to_string())?;
    app.set_menu(menu).map(|_| ()).map_err(|e| e.to_string())
}

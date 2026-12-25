use dockit_core::Language;
use tauri::menu::{
    Menu, MenuBuilder, MenuItem, MenuItemBuilder, PredefinedMenuItem, Submenu, SubmenuBuilder,
};
use tauri::{AppHandle, Wry};

pub fn app_name(app: &AppHandle) -> String {
    app.package_info().name.clone()
}

fn title(lang: Language, name: &str) -> String {
    lang.text(&format!("desktop.menu.title.{name}"))
}

fn predefined(app: &AppHandle, lang: Language, name: &str) -> String {
    lang.fill(
        &format!("desktop.menu.predefined.{name}"),
        &[("app", &app_name(app))],
    )
}

fn item(
    app: &AppHandle,
    lang: Language,
    id: &str,
    acc: Option<&str>,
) -> tauri::Result<MenuItem<Wry>> {
    let label = lang.fill(&format!("desktop.menu.{id}"), &[("app", &app_name(app))]);
    let mut b = MenuItemBuilder::with_id(id, label);
    if let Some(a) = acc {
        b = b.accelerator(a);
    }
    b.build(app)
}

fn build_file_menu(app: &AppHandle, lang: Language) -> tauri::Result<Submenu<Wry>> {
    SubmenuBuilder::new(app, title(lang, "file"))
        .item(&item(app, lang, "file-new", Some("CmdOrCtrl+N"))?)
        .separator()
        .item(&item(app, lang, "file-open", Some("CmdOrCtrl+O"))?)
        .item(&item(
            app,
            lang,
            "file-open-folder",
            Some("CmdOrCtrl+Shift+O"),
        )?)
        .separator()
        .item(&item(app, lang, "file-save", Some("CmdOrCtrl+S"))?)
        .item(&item(app, lang, "file-save-as", Some("CmdOrCtrl+Shift+S"))?)
        .separator()
        .item(&item(
            app,
            lang,
            "file-export-html",
            Some("CmdOrCtrl+Shift+E"),
        )?)
        .item(&item(app, lang, "file-export-pdf", Some("CmdOrCtrl+P"))?)
        .separator()
        .item(&PredefinedMenuItem::close_window(
            app,
            Some(&predefined(app, lang, "close-window")),
        )?)
        .build()
}

fn build_edit_menu(app: &AppHandle, lang: Language) -> tauri::Result<Submenu<Wry>> {
    SubmenuBuilder::new(app, title(lang, "edit"))
        .item(&item(app, lang, "edit-undo", Some("CmdOrCtrl+Z"))?)
        .item(&item(app, lang, "edit-redo", Some("CmdOrCtrl+Shift+Z"))?)
        .separator()
        .item(&PredefinedMenuItem::cut(
            app,
            Some(&predefined(app, lang, "cut")),
        )?)
        .item(&PredefinedMenuItem::copy(
            app,
            Some(&predefined(app, lang, "copy")),
        )?)
        .item(&PredefinedMenuItem::paste(
            app,
            Some(&predefined(app, lang, "paste")),
        )?)
        .item(&PredefinedMenuItem::select_all(
            app,
            Some(&predefined(app, lang, "select-all")),
        )?)
        .separator()
        .item(&item(app, lang, "edit-find", Some("CmdOrCtrl+F"))?)
        .item(&item(app, lang, "edit-replace", Some("CmdOrCtrl+Alt+F"))?)
        .item(&item(
            app,
            lang,
            "edit-find-project",
            Some("CmdOrCtrl+Shift+F"),
        )?)
        .build()
}

fn build_view_menu(app: &AppHandle, lang: Language) -> tauri::Result<Submenu<Wry>> {
    SubmenuBuilder::new(app, title(lang, "view"))
        .item(&item(app, lang, "view-cmd", Some("CmdOrCtrl+K"))?)
        .separator()
        .item(&item(app, lang, "view-zoom-in", Some("CmdOrCtrl+="))?)
        .item(&item(app, lang, "view-zoom-out", Some("CmdOrCtrl+-"))?)
        .item(&item(app, lang, "view-zoom-reset", Some("CmdOrCtrl+0"))?)
        .separator()
        .item(&item(app, lang, "view-sidebar", Some("CmdOrCtrl+\\"))?)
        .item(&item(app, lang, "view-mode-split", Some("CmdOrCtrl+1"))?)
        .item(&item(app, lang, "view-mode-edit", Some("CmdOrCtrl+2"))?)
        .item(&item(app, lang, "view-mode-preview", Some("CmdOrCtrl+3"))?)
        .item(&item(app, lang, "view-mode-toggle", Some("CmdOrCtrl+E"))?)
        .separator()
        .item(&item(app, lang, "view-sync-scroll", None)?)
        .item(&item(app, lang, "view-doctor", Some("CmdOrCtrl+Shift+M"))?)
        .separator()
        .item(&PredefinedMenuItem::fullscreen(
            app,
            Some(&predefined(app, lang, "fullscreen")),
        )?)
        .build()
}

fn build_window_menu(app: &AppHandle, lang: Language) -> tauri::Result<Submenu<Wry>> {
    SubmenuBuilder::new(app, title(lang, "window"))
        .item(&PredefinedMenuItem::minimize(
            app,
            Some(&predefined(app, lang, "minimize")),
        )?)
        .item(&PredefinedMenuItem::maximize(
            app,
            Some(&predefined(app, lang, "maximize")),
        )?)
        .build()
}

fn build_help_menu(app: &AppHandle, lang: Language) -> tauri::Result<Submenu<Wry>> {
    SubmenuBuilder::new(app, title(lang, "help"))
        .item(&item(app, lang, "help-welcome", None)?)
        .item(&item(app, lang, "help-runbook", None)?)
        .item(&item(app, lang, "template-notice", None)?)
        .item(&item(app, lang, "template-howto", None)?)
        .build()
}

#[cfg(target_os = "macos")]
fn build_app_submenu(app: &AppHandle, lang: Language) -> tauri::Result<Submenu<Wry>> {
    SubmenuBuilder::new(app, app_name(app))
        .item(&PredefinedMenuItem::about(
            app,
            Some(&predefined(app, lang, "about")),
            None,
        )?)
        .separator()
        .item(&PredefinedMenuItem::services(
            app,
            Some(&predefined(app, lang, "services")),
        )?)
        .separator()
        .item(&PredefinedMenuItem::hide(
            app,
            Some(&predefined(app, lang, "hide")),
        )?)
        .item(&PredefinedMenuItem::hide_others(
            app,
            Some(&predefined(app, lang, "hide-others")),
        )?)
        .item(&PredefinedMenuItem::show_all(
            app,
            Some(&predefined(app, lang, "show-all")),
        )?)
        .separator()
        .item(&item(app, lang, "app-quit", Some("CmdOrCtrl+Q"))?)
        .build()
}

pub fn build_app_menu(app: &AppHandle, lang: Language) -> tauri::Result<Menu<Wry>> {
    let file_sub = build_file_menu(app, lang)?;
    let edit_sub = build_edit_menu(app, lang)?;
    let view_sub = build_view_menu(app, lang)?;
    let window_sub = build_window_menu(app, lang)?;
    let help_sub = build_help_menu(app, lang)?;
    #[cfg(target_os = "macos")]
    let builder = MenuBuilder::new(app).item(&build_app_submenu(app, lang)?);
    #[cfg(not(target_os = "macos"))]
    let builder = MenuBuilder::new(app);
    builder
        .items(&[&file_sub, &edit_sub, &view_sub, &window_sub, &help_sub])
        .build()
}

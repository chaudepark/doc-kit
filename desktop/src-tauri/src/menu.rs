use tauri::menu::{
    Menu, MenuBuilder, MenuItem, MenuItemBuilder, PredefinedMenuItem, Submenu, SubmenuBuilder,
};

fn menu_item(
    app: &tauri::App,
    id: &str,
    title: &str,
    acc: Option<&str>,
) -> tauri::Result<MenuItem<tauri::Wry>> {
    let mut b = MenuItemBuilder::with_id(id, title);
    if let Some(a) = acc {
        b = b.accelerator(a);
    }
    b.build(app)
}

fn build_file_menu(app: &tauri::App) -> tauri::Result<Submenu<tauri::Wry>> {
    SubmenuBuilder::new(app, "File")
        .item(&menu_item(app, "file-new", "New", Some("CmdOrCtrl+N"))?)
        .separator()
        .item(&menu_item(app, "file-open", "Open…", Some("CmdOrCtrl+O"))?)
        .item(&menu_item(
            app,
            "file-open-folder",
            "Open Folder…",
            Some("CmdOrCtrl+Shift+O"),
        )?)
        .separator()
        .item(&menu_item(app, "file-save", "Save", Some("CmdOrCtrl+S"))?)
        .item(&menu_item(
            app,
            "file-save-as",
            "Save As…",
            Some("CmdOrCtrl+Shift+S"),
        )?)
        .separator()
        .item(&menu_item(
            app,
            "file-export-html",
            "Export HTML…",
            Some("CmdOrCtrl+Shift+E"),
        )?)
        .item(&menu_item(
            app,
            "file-export-pdf",
            "Print / Export PDF…",
            Some("CmdOrCtrl+P"),
        )?)
        .item(&menu_item(
            app,
            "file-copy-confluence",
            "Copy Confluence Format",
            None,
        )?)
        .item(&menu_item(
            app,
            "file-import-confluence",
            "Import Confluence HTML…",
            None,
        )?)
        .separator()
        .item(&PredefinedMenuItem::close_window(app, None)?)
        .build()
}

fn build_edit_menu(app: &tauri::App) -> tauri::Result<Submenu<tauri::Wry>> {
    SubmenuBuilder::new(app, "Edit")
        .item(&menu_item(app, "edit-undo", "Undo", Some("CmdOrCtrl+Z"))?)
        .item(&menu_item(
            app,
            "edit-redo",
            "Redo",
            Some("CmdOrCtrl+Shift+Z"),
        )?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, None)?)
        .item(&PredefinedMenuItem::copy(app, None)?)
        .item(&PredefinedMenuItem::paste(app, None)?)
        .item(&PredefinedMenuItem::select_all(app, None)?)
        .separator()
        .item(&menu_item(app, "edit-find", "Find…", Some("CmdOrCtrl+F"))?)
        .item(&menu_item(
            app,
            "edit-replace",
            "Find and Replace…",
            Some("CmdOrCtrl+Alt+F"),
        )?)
        .item(&menu_item(
            app,
            "edit-find-project",
            "Find in Project…",
            Some("CmdOrCtrl+Shift+F"),
        )?)
        .build()
}

fn build_view_menu(app: &tauri::App) -> tauri::Result<Submenu<tauri::Wry>> {
    SubmenuBuilder::new(app, "View")
        .item(&menu_item(
            app,
            "view-cmd",
            "Command Palette…",
            Some("CmdOrCtrl+K"),
        )?)
        .separator()
        .item(&menu_item(
            app,
            "view-zoom-in",
            "Zoom In",
            Some("CmdOrCtrl+="),
        )?)
        .item(&menu_item(
            app,
            "view-zoom-out",
            "Zoom Out",
            Some("CmdOrCtrl+-"),
        )?)
        .item(&menu_item(
            app,
            "view-zoom-reset",
            "Reset Zoom",
            Some("CmdOrCtrl+0"),
        )?)
        .separator()
        .item(&menu_item(
            app,
            "view-sidebar",
            "Toggle Project Sidebar",
            Some("CmdOrCtrl+\\"),
        )?)
        .item(&menu_item(
            app,
            "view-mode-split",
            "Split View",
            Some("CmdOrCtrl+1"),
        )?)
        .item(&menu_item(
            app,
            "view-mode-edit",
            "Editor Only",
            Some("CmdOrCtrl+2"),
        )?)
        .item(&menu_item(
            app,
            "view-mode-preview",
            "Preview Only",
            Some("CmdOrCtrl+3"),
        )?)
        .separator()
        .item(&menu_item(
            app,
            "view-sync-scroll",
            "Toggle Sync Scroll",
            None,
        )?)
        .item(&menu_item(
            app,
            "view-doctor",
            "Diagnostics (Doctor)",
            Some("CmdOrCtrl+Shift+M"),
        )?)
        .separator()
        .item(&PredefinedMenuItem::fullscreen(app, None)?)
        .build()
}

pub fn build_app_menu(app: &tauri::App) -> tauri::Result<Menu<tauri::Wry>> {
    let file_sub = build_file_menu(app)?;
    let edit_sub = build_edit_menu(app)?;
    let view_sub = build_view_menu(app)?;
    let window_sub = SubmenuBuilder::new(app, "Window")
        .item(&PredefinedMenuItem::minimize(app, None)?)
        .item(&PredefinedMenuItem::maximize(app, None)?)
        .build()?;
    let help_sub = SubmenuBuilder::new(app, "Help")
        .item(&menu_item(app, "help-welcome", "Show Welcome Guide", None)?)
        .item(&menu_item(
            app,
            "help-runbook",
            "Open Runbook Template",
            None,
        )?)
        .build()?;

    #[cfg(target_os = "macos")]
    let builder = {
        let app_sub = SubmenuBuilder::new(app, "doc-kit Studio")
            .item(&PredefinedMenuItem::about(
                app,
                Some("About doc-kit Studio"),
                None,
            )?)
            .separator()
            .item(&PredefinedMenuItem::services(app, None)?)
            .separator()
            .item(&PredefinedMenuItem::hide(app, None)?)
            .item(&PredefinedMenuItem::hide_others(app, None)?)
            .item(&PredefinedMenuItem::show_all(app, None)?)
            .separator()
            .item(&menu_item(
                app,
                "app-quit",
                "Quit doc-kit Studio",
                Some("CmdOrCtrl+Q"),
            )?)
            .build()?;
        MenuBuilder::new(app).item(&app_sub)
    };
    #[cfg(not(target_os = "macos"))]
    let builder = MenuBuilder::new(app);
    builder
        .items(&[&file_sub, &edit_sub, &view_sub, &window_sub, &help_sub])
        .build()
}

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
    SubmenuBuilder::new(app, "ファイル")
        .item(&menu_item(
            app,
            "file-new",
            "白紙ドキュメントを新規作成",
            Some("CmdOrCtrl+N"),
        )?)
        .separator()
        .item(&menu_item(
            app,
            "file-open",
            "ローカルファイルを開く…",
            Some("CmdOrCtrl+O"),
        )?)
        .item(&menu_item(
            app,
            "file-open-folder",
            "プロジェクトフォルダを開く…",
            Some("CmdOrCtrl+Shift+O"),
        )?)
        .separator()
        .item(&menu_item(
            app,
            "file-save",
            "Markdown を保存",
            Some("CmdOrCtrl+S"),
        )?)
        .item(&menu_item(
            app,
            "file-save-as",
            "名前を付けて保存…",
            Some("CmdOrCtrl+Shift+S"),
        )?)
        .separator()
        .item(&menu_item(
            app,
            "file-export-html",
            "単一 HTML として書き出す",
            Some("CmdOrCtrl+Shift+E"),
        )?)
        .item(&menu_item(
            app,
            "file-export-pdf",
            "PDF として印刷・保存",
            Some("CmdOrCtrl+P"),
        )?)
        .item(&menu_item(
            app,
            "file-copy-confluence",
            "Confluence Storage Format をコピー",
            None,
        )?)
        .item(&menu_item(
            app,
            "file-import-confluence",
            "Confluence HTML / XML を取り込む…",
            None,
        )?)
        .separator()
        .item(&PredefinedMenuItem::close_window(
            app,
            Some("ウインドウを閉じる"),
        )?)
        .build()
}

fn build_edit_menu(app: &tauri::App) -> tauri::Result<Submenu<tauri::Wry>> {
    SubmenuBuilder::new(app, "編集")
        .item(&menu_item(
            app,
            "edit-undo",
            "元に戻す (Undo)",
            Some("CmdOrCtrl+Z"),
        )?)
        .item(&menu_item(
            app,
            "edit-redo",
            "やり直す (Redo)",
            Some("CmdOrCtrl+Shift+Z"),
        )?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, Some("切り取り"))?)
        .item(&PredefinedMenuItem::copy(app, Some("コピー"))?)
        .item(&PredefinedMenuItem::paste(app, Some("ペースト"))?)
        .item(&PredefinedMenuItem::select_all(app, Some("すべてを選択"))?)
        .separator()
        .item(&menu_item(
            app,
            "edit-find",
            "ファイル内を検索…",
            Some("CmdOrCtrl+F"),
        )?)
        .item(&menu_item(
            app,
            "edit-replace",
            "ファイル内を検索して置換…",
            Some("CmdOrCtrl+Alt+F"),
        )?)
        .item(&menu_item(
            app,
            "edit-find-project",
            "プロジェクト内を横断検索…",
            Some("CmdOrCtrl+Shift+F"),
        )?)
        .build()
}

fn build_view_menu(app: &tauri::App) -> tauri::Result<Submenu<tauri::Wry>> {
    SubmenuBuilder::new(app, "表示")
        .item(&menu_item(
            app,
            "view-cmd",
            "コマンドパレット",
            Some("CmdOrCtrl+K"),
        )?)
        .separator()
        .item(&menu_item(
            app,
            "view-zoom-in",
            "文字サイズを拡大",
            Some("CmdOrCtrl+="),
        )?)
        .item(&menu_item(
            app,
            "view-zoom-out",
            "文字サイズを縮小",
            Some("CmdOrCtrl+-"),
        )?)
        .item(&menu_item(
            app,
            "view-zoom-reset",
            "文字サイズをリセット",
            Some("CmdOrCtrl+0"),
        )?)
        .separator()
        .item(&menu_item(
            app,
            "view-sidebar",
            "サイドバーを開閉",
            Some("CmdOrCtrl+\\"),
        )?)
        .item(&menu_item(
            app,
            "view-mode-split",
            "表示：分割モード",
            Some("CmdOrCtrl+1"),
        )?)
        .item(&menu_item(
            app,
            "view-mode-edit",
            "表示：編集に集中",
            Some("CmdOrCtrl+2"),
        )?)
        .item(&menu_item(
            app,
            "view-mode-preview",
            "表示：プレビュー全画面",
            Some("CmdOrCtrl+3"),
        )?)
        .separator()
        .item(&menu_item(
            app,
            "view-sync-scroll",
            "連動スクロールを切替",
            None,
        )?)
        .item(&menu_item(
            app,
            "view-doctor",
            "可読性診断 (Doctor) を開閉",
            Some("CmdOrCtrl+Shift+M"),
        )?)
        .separator()
        .item(&PredefinedMenuItem::fullscreen(
            app,
            Some("フルスクリーンにする"),
        )?)
        .build()
}

pub fn build_app_menu(app: &tauri::App) -> tauri::Result<Menu<tauri::Wry>> {
    let file_sub = build_file_menu(app)?;
    let edit_sub = build_edit_menu(app)?;
    let view_sub = build_view_menu(app)?;
    let window_sub = SubmenuBuilder::new(app, "ウインドウ")
        .item(&PredefinedMenuItem::minimize(app, Some("しまう"))?)
        .item(&PredefinedMenuItem::maximize(app, Some("拡大/縮小"))?)
        .build()?;
    let help_sub = SubmenuBuilder::new(app, "ヘルプ")
        .item(&menu_item(
            app,
            "help-welcome",
            "雛形：日本語ガイドを読み込む",
            None,
        )?)
        .item(&menu_item(
            app,
            "help-runbook",
            "雛形：障害対応 Runbook を読み込む",
            None,
        )?)
        .build()?;

    #[cfg(target_os = "macos")]
    let builder = {
        let app_sub = SubmenuBuilder::new(app, "doc-kit Studio")
            .item(&PredefinedMenuItem::about(
                app,
                Some("doc-kit Studio について"),
                None,
            )?)
            .separator()
            .item(&PredefinedMenuItem::services(app, Some("サービス"))?)
            .separator()
            .item(&PredefinedMenuItem::hide(
                app,
                Some("doc-kit Studio を隠す"),
            )?)
            .item(&PredefinedMenuItem::hide_others(app, Some("ほかを隠す"))?)
            .item(&PredefinedMenuItem::show_all(app, Some("すべてを表示"))?)
            .separator()
            .item(&menu_item(
                app,
                "app-quit",
                "doc-kit Studio を終了",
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

use std::path::{Path, PathBuf};

#[must_use]
pub fn joins(root: &Path) -> PathBuf {
    root.join("a.md")
}

#[must_use]
pub fn counts_arguments() -> usize {
    std::env::args_os().count()
}

#[must_use]
pub fn opens_a_url() -> bool {
    tauri_plugin_opener::open_url("https://example.com/", None::<&str>).is_ok()
}

//! Pure-Rust domain crate for doc-kit Studio.
//!
//! Intentionally free of any Tauri / `WebView` dependency so core workspace indexing,
//! project-wide Markdown search, path authorization, and serialization can be
//! unit-tested in milliseconds via `cargo test -p dockit-core`.

pub mod dirty;
pub mod navigation;
pub mod scope;
pub mod workspace;

pub use dirty::{CloseDecision, DirtyGuard};
pub use navigation::{is_allowed_webview_navigation, is_allowed_webview_navigation_for_os};
pub use scope::{
    read_verified, write_explicit_atomic, write_verified, AuthorizedPath, AuthorizedScope,
    ScopeError,
};
pub use workspace::{
    build_folder_payload, collect_md, file_name_of, js_json, search_folder, FileEntry, FilePayload,
    FolderPayload, InitialTarget, SavedFile, SearchHit,
};

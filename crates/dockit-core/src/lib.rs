//! Pure-Rust domain crate for doc-kit Studio.
//!
//! Intentionally free of any Tauri / `WebView` dependency so core workspace indexing,
//! project-wide Markdown search, and serialization can be unit-tested in milliseconds
//! via `cargo test -p dockit-core`.

pub mod workspace;

pub use workspace::{
    build_folder_payload, collect_md, file_name_of, js_json, search_folder, FileEntry, FilePayload,
    FolderPayload, InitialTarget, SavedFile, SearchHit,
};

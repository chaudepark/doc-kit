//! Pure-Rust domain crate for doc-kit Studio.
//!
//! Intentionally free of any Tauri / `WebView` dependency so core workspace indexing,
//! project-wide Markdown search, path authorization, and serialization can be
//! unit-tested in milliseconds via `cargo test -p dockit-core`.

pub mod dirty;
pub mod launch;
pub mod navigation;
pub mod scope;
pub mod workspace;

pub use dirty::{CloseDecision, DirtyGuard};
pub use launch::{launch_request_from_args, InitialOpen, OpenQueue, OpenRequest};
pub use navigation::{is_allowed_webview_navigation, is_allowed_webview_navigation_for_os};
pub use scope::{
    read_verified, write_explicit_atomic, write_verified, AuthorizedPath, AuthorizedScope,
    ScopeError,
};
pub use workspace::{
    build_folder_payload, collect_md, file_name_of, initial_target_from_path, js_json,
    search_folder, FileEntry, FilePayload, FolderPayload, InitialTarget, SavedFile, SearchHit,
};

#[cfg(test)]
mod root_api_tests {
    //! The desktop shell imports from the crate root; these names are its contract.
    #[test]
    fn crate_root_exposes_the_launch_bridge() {
        let queue = crate::OpenQueue::default();
        let request = crate::launch_request_from_args(["app", "x.md"].map(Into::into));
        assert_eq!(
            request
                .as_ref()
                .map(|r: &crate::OpenRequest| r.path.as_path()),
            Some(std::path::Path::new("x.md"))
        );
        assert_eq!(queue.offer(request.unwrap()), None);
    }
}

#[cfg(test)]
pub(crate) mod test_util {
    use std::fs;
    use std::ops::Deref;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    static DIR_SEQ: AtomicU64 = AtomicU64::new(0);

    pub(crate) struct TempDirGuard(PathBuf);

    impl TempDirGuard {
        pub(crate) fn new(tag: &str) -> Self {
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |d| d.as_nanos());
            let seq = DIR_SEQ.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!(
                "dockit-core-{tag}-{}-{seq}-{nanos}",
                std::process::id()
            ));
            fs::create_dir_all(&dir).expect("create temp dir");
            Self(dir)
        }
    }

    impl Deref for TempDirGuard {
        type Target = Path;

        fn deref(&self) -> &Self::Target {
            &self.0
        }
    }

    impl AsRef<Path> for TempDirGuard {
        fn as_ref(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
}

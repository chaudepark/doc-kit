//! Pure-Rust domain crate for doc-kit Studio.
//!
//! Intentionally free of any Tauri / `WebView` dependency so core workspace indexing,
//! project-wide Markdown search, path authorization, and serialization can be
//! unit-tested in milliseconds via `cargo test -p dockit-core`.

pub mod dirty;
pub mod external;
pub mod launch;
pub mod navigation;
pub mod scope;
pub mod workspace;

pub use dirty::{CloseDecision, DirtyGuard};
pub use external::{
    check_external_url, ExternalUrl, ExternalUrlError, PromptGate, PromptTicket,
    EXTERNAL_LINK_CANCEL, EXTERNAL_LINK_OPEN, EXTERNAL_LINK_TITLE, MAX_EXTERNAL_URL_LEN,
};
pub use launch::{launch_request_from_args, InitialOpen, OpenQueue, OpenRequest};
pub use navigation::{is_allowed_webview_navigation, is_allowed_webview_navigation_for_os};
pub use scope::{
    is_refused_root, read_verified, write_explicit_atomic, write_verified, AuthorizedPath,
    AuthorizedScope, ScopeError, MAX_TEXT_FILE_BYTES,
};
pub use workspace::{
    build_folder_payload, file_name_of, js_json, list_markdown, open_target, search_files,
    search_folder, FileEntry, FilePayload, FolderPayload, InitialTarget, ListingCache, SearchHit,
    SearchLimits, WalkLimits, LISTING_TTL,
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

    #[test]
    fn crate_root_exposes_the_bounded_workspace_api() {
        let missing = std::path::Path::new("/nonexistent/dockit-root-api");
        let (files, _) = crate::list_markdown(missing, crate::WalkLimits::default());
        assert_eq!(files, Vec::new());
        let hits = crate::search_files(&files, "x", crate::SearchLimits::default());
        assert_eq!(hits, Vec::new());
        let cache = crate::ListingCache::default();
        assert_eq!(cache.fresh(missing, std::time::Instant::now()), None);
        let later = std::time::Instant::now() + crate::LISTING_TTL;
        assert_eq!(cache.fresh(missing, later), None);
        assert_eq!(
            crate::SearchLimits::default().max_file_bytes,
            crate::MAX_TEXT_FILE_BYTES
        );
        let scope = std::sync::Mutex::new(crate::AuthorizedScope::default());
        assert!(crate::open_target(&scope, missing).is_err());
        assert!(!crate::is_refused_root(missing));
        // Saves answer with the same { name, path } shape as a listing entry.
        let saved: crate::FileEntry = crate::FileEntry {
            name: "a.md".into(),
            path: "/r/a.md".into(),
        };
        assert_eq!(saved.name, "a.md");
    }

    #[test]
    fn crate_root_exposes_the_external_link_check() {
        let url = crate::check_external_url("https://example.com").expect("http(s) is accepted");
        assert_eq!(url.as_str(), "https://example.com/");
        assert_eq!(
            crate::check_external_url("file:///etc/passwd"),
            Err(crate::ExternalUrlError::Scheme)
        );
        let gate = crate::PromptGate::default();
        let ticket: Option<crate::PromptTicket> = gate.try_begin();
        assert!(ticket.is_some() && gate.try_begin().is_none());
        assert_eq!(crate::MAX_EXTERNAL_URL_LEN, 2048);
        assert_ne!(crate::EXTERNAL_LINK_OPEN, crate::EXTERNAL_LINK_CANCEL);
        assert_ne!(crate::EXTERNAL_LINK_TITLE, "");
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

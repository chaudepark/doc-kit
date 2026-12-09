//! Paths handed to the app by the OS (launch arguments, Dock / Finder "Open With",
//! drag-and-drop) and the one queue that delivers them to the `WebView` exactly once.

use crate::workspace::InitialTarget;
use serde::Serialize;
use std::ffi::OsString;
use std::path::PathBuf;
use std::sync::{Mutex, PoisonError};

/// One path to open, plus how many other paths arrived with it and were not opened
/// (the app opens one document or folder at a time; the frontend tells the user about the rest).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OpenRequest {
    pub path: PathBuf,
    pub ignored: usize,
}

impl OpenRequest {
    /// The first of `paths`, counting the others as ignored. `None` when there are none.
    pub fn from_paths<I: IntoIterator<Item = PathBuf>>(paths: I) -> Option<Self> {
        let mut paths = paths.into_iter();
        let path = paths.next()?;
        Some(Self {
            path,
            ignored: paths.count(),
        })
    }
}

/// What `get_initial_target` hands the frontend: the target, flattened (`kind` plus its
/// payload), and how many other paths arrived with it unopened.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct InitialOpen {
    #[serde(flatten)]
    pub target: InitialTarget,
    pub ignored: usize,
}

/// The path given on the command line, if any. `args` is the whole `std::env::args_os()`
/// (program name first); arguments need not be valid Unicode.
pub fn launch_request_from_args<I: IntoIterator<Item = OsString>>(args: I) -> Option<OpenRequest> {
    OpenRequest::from_paths(args.into_iter().skip(1).map(PathBuf::from))
}

#[derive(Debug, Default)]
struct QueueState {
    ready: bool,
    pending: Option<OpenRequest>,
}

/// Hands each OS open request to the frontend through exactly one route: held until the
/// frontend asks for its initial target, dispatched directly afterwards.
#[derive(Debug, Default)]
pub struct OpenQueue(Mutex<QueueState>);

impl OpenQueue {
    /// Offer a request. Returns it back when the frontend is ready, so the caller dispatches
    /// it now; otherwise keeps it for [`OpenQueue::take_on_ready`] and returns `None`.
    #[must_use]
    pub fn offer(&self, request: OpenRequest) -> Option<OpenRequest> {
        let mut state = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if state.ready {
            return Some(request);
        }
        let replaced = state.pending.take().map_or(0, |old| old.ignored + 1);
        state.pending = Some(OpenRequest {
            ignored: request.ignored + replaced,
            ..request
        });
        None
    }

    /// Mark the frontend ready and take the request that arrived before it was.
    #[must_use]
    pub fn take_on_ready(&self) -> Option<OpenRequest> {
        let mut state = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        state.ready = true;
        state.pending.take()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn req(path: &str, ignored: usize) -> OpenRequest {
        OpenRequest {
            path: PathBuf::from(path),
            ignored,
        }
    }

    #[test]
    fn from_paths_opens_the_first_and_counts_the_rest() {
        assert_eq!(OpenRequest::from_paths(Vec::new()), None);
        assert_eq!(
            OpenRequest::from_paths(vec![PathBuf::from("/a.md")]),
            Some(req("/a.md", 0))
        );
        assert_eq!(
            OpenRequest::from_paths(["/a.md", "/b.md", "/c"].map(PathBuf::from)),
            Some(req("/a.md", 2))
        );
    }

    #[test]
    fn launch_args_skip_the_program_name() {
        let args = |v: &[&str]| v.iter().map(OsString::from).collect::<Vec<_>>();
        assert_eq!(launch_request_from_args(Vec::new()), None);
        assert_eq!(launch_request_from_args(args(&["doc-kit-studio"])), None);
        assert_eq!(
            launch_request_from_args(args(&["doc-kit-studio", "/docs"])),
            Some(req("/docs", 0))
        );
        assert_eq!(
            launch_request_from_args(args(&["doc-kit-studio", "/a.md", "/b.md"])),
            Some(req("/a.md", 1))
        );
    }

    #[cfg(unix)]
    #[test]
    fn launch_args_accept_non_unicode_paths() {
        use std::os::unix::ffi::OsStringExt;

        let raw = b"/tmp/caf\xe9.md".to_vec();
        let args = vec![
            OsString::from("doc-kit-studio"),
            OsString::from_vec(raw.clone()),
        ];
        let got = launch_request_from_args(args).expect("a non-UTF-8 argument is still a path");
        assert_eq!(got.path, PathBuf::from(OsString::from_vec(raw)));
        assert_eq!(got.ignored, 0);
    }

    #[test]
    fn initial_open_serializes_flat_with_the_ignored_count() {
        use crate::workspace::{FileEntry, FolderPayload};

        let open = InitialOpen {
            target: InitialTarget::Folder(FolderPayload {
                name: "docs".into(),
                root: "/docs".into(),
                files: vec![FileEntry {
                    name: "a.md".into(),
                    path: "/docs/a.md".into(),
                }],
                truncated: false,
            }),
            ignored: 2,
        };
        assert_eq!(
            serde_json::to_string(&open).unwrap(),
            r#"{"kind":"folder","name":"docs","root":"/docs","files":[{"name":"a.md","path":"/docs/a.md"}],"truncated":false,"ignored":2}"#
        );
    }

    #[test]
    fn queue_holds_requests_until_ready_then_dispatches_directly() {
        let queue = OpenQueue::default();
        // Cold start: the frontend has not asked yet, so the request is held, not dispatched.
        assert_eq!(queue.offer(req("/a.md", 0)), None);
        assert_eq!(queue.take_on_ready(), Some(req("/a.md", 0)));
        // Taken once: a second ask (e.g. a reload) does not open it again.
        assert_eq!(queue.take_on_ready(), None);
        // Once ready, every request goes straight back to the caller and is never also held.
        assert_eq!(queue.offer(req("/b", 1)), Some(req("/b", 1)));
        assert_eq!(queue.take_on_ready(), None);
    }

    #[test]
    fn queue_counts_a_request_replaced_before_ready_as_ignored() {
        let queue = OpenQueue::default();
        assert_eq!(queue.offer(req("/a.md", 1)), None);
        assert_eq!(queue.offer(req("/b.md", 0)), None);
        // The latest wins; the earlier one and its own extras are reported, not dropped silently.
        assert_eq!(queue.take_on_ready(), Some(req("/b.md", 2)));
    }
}

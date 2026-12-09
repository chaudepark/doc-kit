use crate::workspace::InitialTarget;
use serde::Serialize;
use std::ffi::OsString;
use std::path::PathBuf;
use std::sync::{Mutex, PoisonError};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OpenRequest {
    pub path: PathBuf,
    pub ignored: usize,
}

impl OpenRequest {
    pub fn from_paths<I: IntoIterator<Item = PathBuf>>(paths: I) -> Option<Self> {
        let mut paths = paths.into_iter();
        let path = paths.next()?;
        Some(Self {
            path,
            ignored: paths.count(),
        })
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct InitialOpen {
    #[serde(flatten)]
    pub target: InitialTarget,
    pub ignored: usize,
}

pub fn launch_request_from_args<I: IntoIterator<Item = OsString>>(
    args_with_program_name_first: I,
) -> Option<OpenRequest> {
    OpenRequest::from_paths(
        args_with_program_name_first
            .into_iter()
            .skip(1)
            .map(PathBuf::from),
    )
}

#[derive(Debug, Default)]
struct QueueState {
    frontend_ready: bool,
    held_until_frontend_ready: Option<OpenRequest>,
}

#[derive(Debug, Default)]
pub struct OpenQueue(Mutex<QueueState>);

impl OpenQueue {
    #[must_use]
    pub fn offer(&self, request: OpenRequest) -> Option<OpenRequest> {
        let mut state = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if state.frontend_ready {
            return Some(request);
        }
        let replaced = state
            .held_until_frontend_ready
            .take()
            .map_or(0, |old| old.ignored + 1);
        state.held_until_frontend_ready = Some(OpenRequest {
            ignored: request.ignored + replaced,
            ..request
        });
        None
    }

    #[must_use]
    pub fn take_on_ready(&self) -> Option<OpenRequest> {
        let mut state = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        state.frontend_ready = true;
        state.held_until_frontend_ready.take()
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
    fn a_request_before_the_frontend_is_ready_is_held_not_dispatched() {
        let queue = OpenQueue::default();
        assert_eq!(queue.offer(req("/a.md", 0)), None);
        assert_eq!(queue.take_on_ready(), Some(req("/a.md", 0)));
    }

    #[test]
    fn a_held_request_is_taken_once_so_a_reload_does_not_open_it_again() {
        let queue = OpenQueue::default();
        assert_eq!(queue.offer(req("/a.md", 0)), None);
        assert_eq!(queue.take_on_ready(), Some(req("/a.md", 0)));
        assert_eq!(queue.take_on_ready(), None);
    }

    #[test]
    fn once_ready_every_request_goes_straight_back_to_the_caller_and_is_never_also_held() {
        let queue = OpenQueue::default();
        assert_eq!(queue.take_on_ready(), None);
        assert_eq!(queue.offer(req("/b", 1)), Some(req("/b", 1)));
        assert_eq!(queue.take_on_ready(), None);
    }

    #[test]
    fn the_latest_held_request_wins_and_reports_the_replaced_one_and_its_extras_as_ignored() {
        let queue = OpenQueue::default();
        assert_eq!(queue.offer(req("/a.md", 1)), None);
        assert_eq!(queue.offer(req("/b.md", 0)), None);
        assert_eq!(queue.take_on_ready(), Some(req("/b.md", 2)));
    }
}

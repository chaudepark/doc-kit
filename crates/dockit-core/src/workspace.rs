use crate::scope::{
    decode_text, is_hidden_name, is_refused_root, read_verified, AuthorizedScope, ScopeError,
    MAX_TEXT_FILE_BYTES,
};
use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct FilePayload {
    pub name: String,
    pub path: String,
    pub content: String,
}

/// A document's display name and path: an entry of a folder listing, and what a save returns.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct FileEntry {
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct FolderPayload {
    pub name: String,
    pub root: String,
    pub files: Vec<FileEntry>,
    /// The walk stopped at a [`WalkLimits`] bound, so `files` may be incomplete.
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct SearchHit {
    pub name: String,
    pub path: String,
    pub line: usize,
    pub preview: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum InitialTarget {
    File(FilePayload),
    Folder(FolderPayload),
}

/// How much of a folder [`list_markdown`] may look at before it stops and reports the listing
/// as truncated. Symlinks are never followed and each directory is read at most once, so a
/// link loop cannot make the walk run forever; these bounds cap everything else.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WalkLimits {
    /// Markdown files listed.
    pub max_files: usize,
    /// Directory levels below the root that are read.
    pub max_depth: usize,
    /// Directory entries (of any kind) examined.
    pub max_entries: usize,
    /// Wall-clock time spent walking.
    pub max_duration: Duration,
}

impl Default for WalkLimits {
    fn default() -> Self {
        Self {
            max_files: 300,
            max_depth: 16,
            max_entries: 20_000,
            max_duration: Duration::from_secs(3),
        }
    }
}

/// How much work one project search may do.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SearchLimits {
    pub max_hits: usize,
    /// Files larger than this are skipped (the same cap as opening a file).
    pub max_file_bytes: u64,
    /// Bytes read across all files.
    pub max_total_bytes: u64,
    pub max_duration: Duration,
}

impl Default for SearchLimits {
    fn default() -> Self {
        Self {
            max_hits: 120,
            max_file_bytes: MAX_TEXT_FILE_BYTES,
            max_total_bytes: 64 * 1024 * 1024,
            max_duration: Duration::from_secs(2),
        }
    }
}

#[must_use]
pub fn file_name_of(p: &Path) -> String {
    p.file_name().map_or_else(
        || "untitled.md".to_string(),
        |s| s.to_string_lossy().into_owned(),
    )
}

fn is_markdown(p: &Path) -> bool {
    matches!(
        p.extension()
            .and_then(|s| s.to_str())
            .map(str::to_ascii_lowercase)
            .as_deref(),
        Some("md" | "markdown")
    )
}

fn is_skipped_dir_name(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "node_modules" | "target" | "dist"
    )
}

/// Directories already read during one walk, by filesystem identity where the platform
/// exposes it, so no directory is read twice even if it is reachable by two routes.
#[derive(Default)]
struct SeenDirs(HashSet<(u64, u64)>);

impl SeenDirs {
    #[cfg(unix)]
    fn first_visit(&mut self, dir: &Path) -> bool {
        use std::os::unix::fs::MetadataExt;
        fs::symlink_metadata(dir).is_ok_and(|m| self.0.insert((m.dev(), m.ino())))
    }

    #[cfg(not(unix))]
    fn first_visit(&mut self, _dir: &Path) -> bool {
        // std exposes no stable directory identity here without extra crates or unsafe code;
        // symlinks and junctions are never followed and the depth / entry bounds still apply.
        let _ = &self.0;
        true
    }
}

struct WalkItem {
    path: PathBuf,
    is_dir: bool,
    depth: usize,
}

/// Every Markdown file under `root` (sorted, depth first), within `limits`. Hidden entries,
/// `node_modules` / `target` / `dist`, symlinks and names that are not valid Unicode (they
/// could not be opened again through the JSON bridge) are skipped.
#[must_use]
pub fn list_markdown(root: &Path, limits: WalkLimits) -> (Vec<FileEntry>, bool) {
    let deadline = Instant::now().checked_add(limits.max_duration);
    let mut files = Vec::new();
    let mut truncated = false;
    let mut entries_seen = 0usize;
    let mut seen = SeenDirs::default();
    let mut stack = vec![WalkItem {
        path: root.to_path_buf(),
        is_dir: true,
        depth: 0,
    }];
    'walk: while let Some(item) = stack.pop() {
        if !item.is_dir {
            if files.len() >= limits.max_files {
                truncated = true;
                break;
            }
            let rel = item
                .path
                .strip_prefix(root)
                .unwrap_or(&item.path)
                .to_string_lossy()
                .replace('\\', "/");
            files.push(FileEntry {
                name: rel,
                path: item.path.to_string_lossy().into_owned(),
            });
            continue;
        }
        if deadline.is_some_and(|d| Instant::now() >= d) {
            truncated = true;
            break;
        }
        if item.depth > limits.max_depth {
            truncated = true;
            continue;
        }
        if !seen.first_visit(&item.path) {
            continue;
        }
        let Ok(entries) = fs::read_dir(&item.path) else {
            continue;
        };
        let mut children = Vec::new();
        for entry in entries {
            entries_seen += 1;
            if entries_seen > limits.max_entries {
                truncated = true;
                break 'walk;
            }
            let Ok(entry) = entry else {
                continue;
            };
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            let name = entry.file_name();
            // Never follow symlinked files or directories during a workspace scan
            if ft.is_symlink() || is_hidden_name(&name) {
                continue;
            }
            let Some(name) = name.to_str() else {
                continue;
            };
            let path = entry.path();
            if ft.is_dir() && !is_skipped_dir_name(name) {
                children.push(WalkItem {
                    path,
                    is_dir: true,
                    depth: item.depth + 1,
                });
            } else if ft.is_file() && is_markdown(&path) {
                children.push(WalkItem {
                    path,
                    is_dir: false,
                    depth: item.depth + 1,
                });
            }
        }
        children.sort_by(|a, b| a.path.cmp(&b.path));
        stack.extend(children.into_iter().rev());
    }
    (files, truncated)
}

#[must_use]
pub fn build_folder_payload(root: &Path) -> FolderPayload {
    let (files, truncated) = list_markdown(root, WalkLimits::default());
    FolderPayload {
        name: file_name_of(root),
        root: root.to_string_lossy().into_owned(),
        files,
        truncated,
    }
}

/// Case-insensitive search through `files` (a listing from [`list_markdown`]), within `limits`.
#[must_use]
pub fn search_files(files: &[FileEntry], query: &str, limits: SearchLimits) -> Vec<SearchHit> {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Vec::new();
    }
    let deadline = Instant::now().checked_add(limits.max_duration);
    let mut budget = limits.max_total_bytes;
    let mut hits = Vec::new();
    for f in files {
        if hits.len() >= limits.max_hits || deadline.is_some_and(|d| Instant::now() >= d) {
            break;
        }
        let Ok(meta) = fs::symlink_metadata(&f.path) else {
            continue;
        };
        if meta.file_type().is_symlink() || !meta.is_file() || meta.len() > limits.max_file_bytes {
            continue;
        }
        if meta.len() > budget {
            break;
        }
        let mut bytes = Vec::new();
        let read = fs::File::open(&f.path).and_then(|file| {
            file.take(limits.max_file_bytes.saturating_add(1))
                .read_to_end(&mut bytes)
        });
        let Ok(read) = read else {
            continue;
        };
        budget = budget.saturating_sub(read as u64);
        let Ok(content) = decode_text(bytes) else {
            continue;
        };
        for (idx, line) in content.lines().enumerate() {
            if line.to_lowercase().contains(&q) {
                let preview: String = line.trim().chars().take(120).collect();
                hits.push(SearchHit {
                    name: f.name.clone(),
                    path: f.path.clone(),
                    line: idx + 1,
                    preview,
                });
                if hits.len() >= limits.max_hits {
                    break;
                }
            }
        }
    }
    hits
}

/// List `root` and search it (no cache); see [`search_files`].
#[must_use]
pub fn search_folder(root: &Path, query: &str) -> Vec<SearchHit> {
    if query.trim().is_empty() || !root.is_dir() {
        return Vec::new();
    }
    let (files, _) = list_markdown(root, WalkLimits::default());
    search_files(&files, query, SearchLimits::default())
}

/// How long a folder listing is reused for project search before the folder is walked again.
pub const LISTING_TTL: Duration = Duration::from_secs(10);

/// The last folder listing, so typing in project search does not walk the tree per keystroke.
#[derive(Debug, Default)]
pub struct ListingCache(Mutex<Option<(PathBuf, Instant, Vec<FileEntry>)>>);

impl ListingCache {
    pub fn store(&self, root: &Path, files: &[FileEntry], now: Instant) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) =
            Some((root.to_path_buf(), now, files.to_vec()));
    }

    /// The listing of `root`, if one was stored less than [`LISTING_TTL`] before `now`.
    #[must_use]
    pub fn fresh(&self, root: &Path, now: Instant) -> Option<Vec<FileEntry>> {
        let slot = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let (cached_root, at, files) = slot.as_ref()?;
        (cached_root == root && now.saturating_duration_since(*at) < LISTING_TTL)
            .then(|| files.clone())
    }

    /// Forget the listing (a save may have added a file).
    pub fn clear(&self) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = None;
    }
}

/// Authorize a path the user opened (launch argument, OS open, drop) and build its payload.
/// The scope lock is held only to authorize; the folder walk and the read run outside it.
pub fn open_target(
    scope: &Mutex<AuthorizedScope>,
    path: &Path,
) -> Result<InitialTarget, ScopeError> {
    let lock = || scope.lock().map_err(|_| ScopeError::AccessDenied);
    if path.is_dir() {
        let canon = lock()?.allow_dir(path).ok_or_else(|| {
            if is_refused_root(path) {
                ScopeError::RefusedRoot
            } else {
                ScopeError::AccessDenied
            }
        })?;
        return Ok(InitialTarget::Folder(build_folder_payload(&canon)));
    }
    if !path.is_file() {
        return Err(ScopeError::Io(io::Error::from(io::ErrorKind::NotFound)));
    }
    let canon = lock()?.allow_file(path).ok_or(ScopeError::AccessDenied)?;
    let auth = lock()?
        .authorize_read(&canon)
        .ok_or(ScopeError::AccessDenied)?;
    let content = read_verified(&auth)?;
    Ok(InitialTarget::File(FilePayload {
        name: file_name_of(path),
        path: canon.to_string_lossy().into_owned(),
        content,
    }))
}

pub fn js_json<T: Serialize>(value: &T) -> Option<String> {
    serde_json::to_string(value).ok().map(|s| {
        s.replace('\u{2028}', "\\u2028")
            .replace('\u{2029}', "\\u2029")
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::TempDirGuard;

    fn temp_dir(tag: &str) -> TempDirGuard {
        TempDirGuard::new(tag)
    }

    #[test]
    fn search_reads_utf16_files_and_skips_undecodable_ones() {
        let root = temp_dir("search-encodings");
        let mut utf16 = vec![0xFF, 0xFE];
        utf16.extend(
            "# Guide\nneedle in UTF-16\n"
                .encode_utf16()
                .flat_map(u16::to_le_bytes),
        );
        fs::write(root.join("a.md"), utf16).unwrap();
        fs::write(
            root.join("b.md"),
            [b"needle ".as_slice(), &[0x8C, 0xA9]].concat(),
        )
        .unwrap();
        fs::write(root.join("c.md"), "needle in UTF-8").unwrap();

        let hits = search_folder(&root, "needle");
        let found: Vec<(&str, usize, &str)> = hits
            .iter()
            .map(|h| (h.name.as_str(), h.line, h.preview.as_str()))
            .collect();
        assert_eq!(
            found,
            [
                ("a.md", 2, "needle in UTF-16"),
                ("c.md", 1, "needle in UTF-8")
            ]
        );
    }

    #[test]
    fn collects_markdown_and_ignores_hidden_or_build_dirs() {
        let root = temp_dir("collect");
        fs::create_dir_all(root.join("docs")).unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::create_dir_all(root.join("target")).unwrap();
        fs::write(root.join("README.md"), "# Hello").unwrap();
        fs::write(root.join("docs/guide.markdown"), "# Guide").unwrap();
        fs::write(root.join("docs/ignore.txt"), "skip").unwrap();
        fs::write(root.join(".git/HEAD.md"), "skip").unwrap();
        fs::write(root.join("target/out.md"), "skip").unwrap();

        let payload = build_folder_payload(&root);
        let names: Vec<&str> = payload.files.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, vec!["README.md", "docs/guide.markdown"]);
    }

    #[test]
    fn searches_across_project_case_insensitively() {
        let root = temp_dir("search");
        fs::write(root.join("a.md"), "First line\nWCAG AA Contrast\n").unwrap();
        fs::write(root.join("b.md"), "no match here\n").unwrap();

        let hits = search_folder(&root, "wcag aa");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].name, "a.md");
        assert_eq!(hits[0].line, 2);
        assert!(hits[0].preview.contains("WCAG AA"));
    }

    #[test]
    fn file_entry_is_the_name_and_path_studio_reads() {
        // Listings and the save commands both hand Studio exactly { name, path }.
        let entry = FileEntry {
            name: "a.md".into(),
            path: "/r/a.md".into(),
        };
        assert_eq!(
            js_json(&entry).unwrap(),
            r#"{"name":"a.md","path":"/r/a.md"}"#
        );
    }

    #[test]
    fn escapes_js_line_separators() {
        let escaped = js_json(&"a\u{2028}b\u{2029}c").unwrap();
        assert!(escaped.contains("\\u2028"));
        assert!(escaped.contains("\\u2029"));
    }

    #[cfg(unix)]
    #[test]
    fn collect_and_search_skip_symlinks_to_outside_and_hidden_dirs() {
        use std::os::unix::fs::symlink;

        let root = temp_dir("sym-scan-root");
        let outside = temp_dir("sym-scan-out");
        fs::write(root.join("ok.md"), "# Safe\nsafeneedle\n").unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::write(root.join(".git/HEAD.md"), "hiddenneedle\n").unwrap();
        fs::write(outside.join("secret.md"), "outsideneedle\n").unwrap();

        symlink(&outside, root.join("outdir")).unwrap();
        symlink(outside.join("secret.md"), root.join("filelink.md")).unwrap();
        symlink(root.join(".git"), root.join("gitlink")).unwrap();

        let payload = build_folder_payload(&root);
        let names: Vec<&str> = payload.files.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, vec!["ok.md"]);

        assert_eq!(search_folder(&root, "outsideneedle"), Vec::new());
        assert_eq!(search_folder(&root, "hiddenneedle"), Vec::new());
        let safe_hits = search_folder(&root, "safeneedle");
        assert_eq!(safe_hits.len(), 1);
        assert_eq!(safe_hits[0].name, "ok.md");
    }

    #[test]
    fn listing_enforces_max_files_cap() {
        const MAX_FILES: usize = 300;
        assert_eq!(WalkLimits::default().max_files, MAX_FILES);
        let root = temp_dir("max-files");
        for idx in 0..(MAX_FILES + 20) {
            fs::write(root.join(format!("f{idx:03}.md")), "# Doc\n").unwrap();
        }

        let payload = build_folder_payload(&root);
        assert_eq!(payload.files.len(), MAX_FILES);
        assert!(payload.truncated);
        assert_eq!(payload.files.first().unwrap().name, "f000.md");
        assert_eq!(
            payload.files.last().unwrap().name,
            format!("f{:03}.md", MAX_FILES - 1)
        );
    }

    #[test]
    fn search_folder_enforces_max_hits_cap_and_empty_inputs() {
        const MAX_HITS: usize = 120;
        assert_eq!(SearchLimits::default().max_hits, MAX_HITS);
        let root = temp_dir("max-hits");
        let lines = "match needle line\n".repeat(MAX_HITS / 2 + 15);
        fs::write(root.join("a.md"), &lines).unwrap();
        fs::write(root.join("b.md"), &lines).unwrap();

        let hits = search_folder(&root, "needle");
        assert_eq!(hits.len(), MAX_HITS);
        assert_eq!(search_folder(&root, "   "), Vec::new());
        assert_eq!(search_folder(&root.join("a.md"), "needle"), Vec::new());
    }

    #[cfg(unix)]
    #[test]
    fn collect_and_search_terminate_on_symlink_directory_cycle() {
        use std::os::unix::fs::symlink;

        let root = temp_dir("sym-cycle");
        let sub = root.join("a");
        fs::create_dir_all(&sub).unwrap();
        fs::write(sub.join("doc.md"), "# Cycle\ncycleneedle\n").unwrap();
        symlink(&sub, sub.join("loop")).unwrap();
        symlink(root.as_ref(), root.join("self_loop")).unwrap();

        let payload = build_folder_payload(&root);
        let names: Vec<&str> = payload.files.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, vec!["a/doc.md"]);

        let hits = search_folder(&root, "cycleneedle");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].name, "a/doc.md");
    }

    #[test]
    fn open_target_handles_files_folders_dotfiles_and_missing() {
        let root = temp_dir("init-target");
        let doc = root.join("guide.md");
        let dot = root.join(".env.md");
        let missing = root.join("missing.md");
        fs::write(&doc, "# Guide\n").unwrap();
        fs::write(&dot, "# Explicit Dot\n").unwrap();

        let dir_scope = Mutex::new(AuthorizedScope::default());
        match open_target(&dir_scope, &root).expect("an existing directory opens as a folder") {
            InitialTarget::Folder(payload) => {
                assert_eq!(
                    payload.root,
                    fs::canonicalize(&root).unwrap().to_string_lossy()
                );
                let names: Vec<&str> = payload.files.iter().map(|f| f.name.as_str()).collect();
                assert_eq!(names, vec!["guide.md"]);
                assert!(!payload.truncated);
            }
            InitialTarget::File(_) => panic!("expected InitialTarget::Folder"),
        }
        assert!(dir_scope.lock().unwrap().is_dir_allowed(&root));

        let file_scope = Mutex::new(AuthorizedScope::default());
        match open_target(&file_scope, &doc).expect("an existing file opens as a file") {
            InitialTarget::File(payload) => {
                assert_eq!(payload.name, "guide.md");
                assert_eq!(
                    payload.path,
                    fs::canonicalize(&doc).unwrap().to_string_lossy()
                );
                assert_eq!(payload.content, "# Guide\n");
            }
            InitialTarget::Folder(_) => panic!("expected InitialTarget::File"),
        }
        assert!(file_scope.lock().unwrap().is_file_allowed_read(&doc));
        assert!(!file_scope.lock().unwrap().is_dir_allowed(&root));

        // Explicitly opened dotfile is authorized as an individual file
        let dot_scope = Mutex::new(AuthorizedScope::default());
        assert!(matches!(
            open_target(&dot_scope, &dot),
            Ok(InitialTarget::File(ref f)) if f.content == "# Explicit Dot\n"
        ));
        assert!(dot_scope.lock().unwrap().is_file_allowed_read(&dot));

        // A whole drive / home folder is refused with a reason the user can act on
        let root_scope = Mutex::new(AuthorizedScope::default());
        assert!(matches!(
            open_target(&root_scope, Path::new("/")),
            Err(ScopeError::RefusedRoot)
        ));
        assert!(!root_scope.lock().unwrap().is_dir_allowed(Path::new("/")));

        // Non-existent path is an error and authorizes nothing
        let missing_scope = Mutex::new(AuthorizedScope::default());
        assert!(matches!(
            open_target(&missing_scope, &missing),
            Err(ScopeError::Io(ref e)) if e.kind() == io::ErrorKind::NotFound
        ));
        assert!(!missing_scope
            .lock()
            .unwrap()
            .is_file_allowed_write(&missing));
    }

    fn limits() -> WalkLimits {
        WalkLimits {
            max_files: 1000,
            max_depth: 16,
            max_entries: 1000,
            max_duration: Duration::from_secs(30),
        }
    }

    #[test]
    fn walk_stops_at_the_entry_budget_and_says_so() {
        let root = temp_dir("walk-entries");
        for idx in 0..40 {
            fs::write(root.join(format!("noise{idx:02}.bin")), "x").unwrap();
        }
        fs::write(root.join("zz.md"), "# Late\n").unwrap();
        let (files, truncated) = list_markdown(
            &root,
            WalkLimits {
                max_entries: 10,
                ..limits()
            },
        );
        assert!(truncated);
        assert!(files.len() <= 1);
        let (files, truncated) = list_markdown(&root, limits());
        assert!(!truncated);
        assert_eq!(files.len(), 1);
    }

    #[test]
    fn walk_stops_below_the_depth_limit_and_says_so() {
        let root = temp_dir("walk-depth");
        fs::create_dir_all(root.join("a/b/c")).unwrap();
        fs::write(root.join("a/top.md"), "# Top\n").unwrap();
        fs::write(root.join("a/b/c/deep.md"), "# Deep\n").unwrap();
        let (files, truncated) = list_markdown(
            &root,
            WalkLimits {
                max_depth: 1,
                ..limits()
            },
        );
        let names: Vec<&str> = files.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, vec!["a/top.md"]);
        assert!(truncated);
        let (files, truncated) = list_markdown(&root, limits());
        assert_eq!(files.len(), 2);
        assert!(!truncated);
    }

    #[test]
    fn walk_stops_at_the_time_limit_and_says_so() {
        let root = temp_dir("walk-time");
        fs::write(root.join("a.md"), "# A\n").unwrap();
        let (files, truncated) = list_markdown(
            &root,
            WalkLimits {
                max_duration: Duration::ZERO,
                ..limits()
            },
        );
        assert_eq!(files, Vec::new());
        assert!(truncated);
    }

    #[test]
    fn search_skips_oversized_files_and_stops_at_its_byte_budget() {
        let root = temp_dir("search-bytes");
        fs::write(root.join("a.md"), "needle small\n").unwrap();
        fs::write(
            root.join("b.md"),
            format!("needle big\n{}", "x".repeat(200)),
        )
        .unwrap();
        fs::write(root.join("c.md"), "needle after\n").unwrap();
        let (files, _) = list_markdown(&root, limits());
        let base = SearchLimits {
            max_hits: 100,
            max_file_bytes: 100,
            max_total_bytes: 1000,
            max_duration: Duration::from_secs(30),
        };
        let names = |hits: Vec<SearchHit>| hits.into_iter().map(|h| h.name).collect::<Vec<_>>();
        // b.md is over the per-file cap: skipped, the search goes on
        assert_eq!(
            names(search_files(&files, "needle", base)),
            ["a.md", "c.md"]
        );
        // the total budget runs out after a.md
        let tight = SearchLimits {
            max_total_bytes: 20,
            ..base
        };
        assert_eq!(names(search_files(&files, "needle", tight)), ["a.md"]);
        let timed_out = SearchLimits {
            max_duration: Duration::ZERO,
            ..base
        };
        assert_eq!(search_files(&files, "needle", timed_out), Vec::new());
    }

    #[test]
    fn listing_cache_serves_a_fresh_listing_of_the_same_root_only() {
        let cache = ListingCache::default();
        let t0 = Instant::now();
        let files = vec![FileEntry {
            name: "a.md".into(),
            path: "/r/a.md".into(),
        }];
        assert_eq!(cache.fresh(Path::new("/r"), t0), None);
        cache.store(Path::new("/r"), &files, t0);
        assert_eq!(
            cache.fresh(Path::new("/r"), t0 + LISTING_TTL / 2),
            Some(files.clone())
        );
        assert_eq!(cache.fresh(Path::new("/other"), t0), None);
        assert_eq!(cache.fresh(Path::new("/r"), t0 + LISTING_TTL), None);
        cache.clear();
        assert_eq!(cache.fresh(Path::new("/r"), t0), None);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn walk_skips_names_that_cannot_cross_the_json_bridge() {
        use std::ffi::OsStr;
        use std::os::unix::ffi::OsStrExt;

        let root = temp_dir("walk-non-utf8");
        fs::write(root.join(OsStr::from_bytes(b"a\xff.md")), "# Lossy\n").unwrap();
        fs::write(root.join("b.md"), "# Fine\n").unwrap();
        let (files, _) = list_markdown(&root, limits());
        let names: Vec<&str> = files.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, vec!["b.md"]);
    }
}

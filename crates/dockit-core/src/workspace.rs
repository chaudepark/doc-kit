use crate::scope::{
    canonicalize_existing, decode_text, is_hidden_name, is_refused_root, read_verified,
    read_verified_bytes_within, AuthorizedScope, ScopeError, MAX_TEXT_FILE_BYTES,
};
use serde::Serialize;
use std::collections::HashSet;
use std::ffi::OsStr;
use std::fs;
use std::io;
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct FilePayload {
    pub name: String,
    pub path: String,
    pub content: String,
}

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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WalkLimits {
    pub max_markdown_files: usize,
    pub max_dir_levels_below_root: usize,
    pub max_dir_entries_examined: usize,
    pub max_duration: Duration,
}

impl Default for WalkLimits {
    fn default() -> Self {
        Self {
            max_markdown_files: 300,
            max_dir_levels_below_root: 16,
            max_dir_entries_examined: 20_000,
            max_duration: Duration::from_secs(3),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SearchLimits {
    pub max_hits: usize,
    pub max_file_bytes: u64,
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

const SEARCH_PREVIEW_CHARS: usize = 120;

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

fn has_passed(deadline: Option<Instant>) -> bool {
    deadline.is_some_and(|d| Instant::now() >= d)
}

#[derive(Default)]
struct DirsAlreadyReadByIdentity(HashSet<(u64, u64)>);

impl DirsAlreadyReadByIdentity {
    #[cfg(unix)]
    fn first_visit(&mut self, dir: &Path) -> bool {
        use std::os::unix::fs::MetadataExt;
        fs::symlink_metadata(dir).is_ok_and(|m| self.0.insert((m.dev(), m.ino())))
    }

    #[cfg(not(unix))]
    fn first_visit(&mut self, _dir: &Path) -> bool {
        let _ = &self.0;
        true
    }
}

struct WalkItem {
    path: PathBuf,
    is_dir: bool,
    depth: usize,
}

fn never_follow_symlinks_nor_list_hidden_entries(file_type: fs::FileType, name: &OsStr) -> bool {
    file_type.is_symlink() || is_hidden_name(name)
}

fn walk_item_for_entry(entry: io::Result<fs::DirEntry>, depth: usize) -> Option<WalkItem> {
    let entry = entry.ok()?;
    let file_type = entry.file_type().ok()?;
    let name = entry.file_name();
    if never_follow_symlinks_nor_list_hidden_entries(file_type, &name) {
        return None;
    }
    let name_that_can_cross_the_json_bridge = name.to_str()?;
    let path = entry.path();
    if file_type.is_dir() && !is_skipped_dir_name(name_that_can_cross_the_json_bridge) {
        return Some(WalkItem {
            path,
            is_dir: true,
            depth,
        });
    }
    (file_type.is_file() && is_markdown(&path)).then_some(WalkItem {
        path,
        is_dir: false,
        depth,
    })
}

fn entry_relative_to(root: &Path, path: &Path) -> FileEntry {
    let rel = path
        .strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/");
    FileEntry {
        name: rel,
        path: path.to_string_lossy().into_owned(),
    }
}

struct MarkdownWalk<'a> {
    root: &'a Path,
    limits: WalkLimits,
    deadline: Option<Instant>,
    files: Vec<FileEntry>,
    truncated: bool,
    dir_entries_examined: usize,
    dirs_already_read: DirsAlreadyReadByIdentity,
    stack: Vec<WalkItem>,
}

impl<'a> MarkdownWalk<'a> {
    fn new(root: &'a Path, limits: WalkLimits) -> Self {
        Self {
            root,
            limits,
            deadline: Instant::now().checked_add(limits.max_duration),
            files: Vec::new(),
            truncated: false,
            dir_entries_examined: 0,
            dirs_already_read: DirsAlreadyReadByIdentity::default(),
            stack: vec![WalkItem {
                path: root.to_path_buf(),
                is_dir: true,
                depth: 0,
            }],
        }
    }

    fn stop_truncated(&mut self) -> ControlFlow<()> {
        self.truncated = true;
        ControlFlow::Break(())
    }

    fn visit_next(&mut self) -> ControlFlow<()> {
        let Some(item) = self.stack.pop() else {
            return ControlFlow::Break(());
        };
        if item.is_dir {
            return self.read_dir(&item);
        }
        self.list_file(&item)
    }

    fn list_file(&mut self, item: &WalkItem) -> ControlFlow<()> {
        if self.files.len() >= self.limits.max_markdown_files {
            return self.stop_truncated();
        }
        self.files.push(entry_relative_to(self.root, &item.path));
        ControlFlow::Continue(())
    }

    fn count_dir_entry_within_budget(&mut self) -> ControlFlow<()> {
        self.dir_entries_examined += 1;
        if self.dir_entries_examined > self.limits.max_dir_entries_examined {
            return self.stop_truncated();
        }
        ControlFlow::Continue(())
    }

    fn read_dir(&mut self, item: &WalkItem) -> ControlFlow<()> {
        if has_passed(self.deadline) {
            return self.stop_truncated();
        }
        if item.depth > self.limits.max_dir_levels_below_root {
            self.truncated = true;
            return ControlFlow::Continue(());
        }
        if !self.dirs_already_read.first_visit(&item.path) {
            return ControlFlow::Continue(());
        }
        let Ok(entries) = fs::read_dir(&item.path) else {
            return ControlFlow::Continue(());
        };
        let mut children = Vec::new();
        for entry in entries {
            self.count_dir_entry_within_budget()?;
            children.extend(walk_item_for_entry(entry, item.depth + 1));
        }
        children.sort_by(|a, b| a.path.cmp(&b.path));
        self.stack.extend(children.into_iter().rev());
        ControlFlow::Continue(())
    }
}

#[must_use]
pub fn list_markdown(root: &Path, limits: WalkLimits) -> (Vec<FileEntry>, bool) {
    let mut walk = MarkdownWalk::new(root, limits);
    while walk.visit_next().is_continue() {}
    (walk.files, walk.truncated)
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

struct ProjectSearch {
    lowercase_query: String,
    limits: SearchLimits,
    deadline: Option<Instant>,
    bytes_left_to_read: u64,
    hits: Vec<SearchHit>,
}

impl ProjectSearch {
    fn search_file(&mut self, file: &FileEntry) -> ControlFlow<()> {
        if self.hits.len() >= self.limits.max_hits || has_passed(self.deadline) {
            return ControlFlow::Break(());
        }
        let Ok(meta) = fs::symlink_metadata(&file.path) else {
            return ControlFlow::Continue(());
        };
        if meta.file_type().is_symlink()
            || !meta.is_file()
            || meta.len() > self.limits.max_file_bytes
        {
            return ControlFlow::Continue(());
        }
        if meta.len() > self.bytes_left_to_read {
            return ControlFlow::Break(());
        }
        let Some(content) = self.read_text_charging_the_byte_budget(&file.path) else {
            return ControlFlow::Continue(());
        };
        self.collect_matching_lines(file, &content);
        ControlFlow::Continue(())
    }

    fn read_text_charging_the_byte_budget(&mut self, path: &str) -> Option<String> {
        let bytes = read_verified_bytes_within(Path::new(path), self.limits.max_file_bytes).ok()?;
        self.bytes_left_to_read = self.bytes_left_to_read.saturating_sub(bytes.len() as u64);
        decode_text(bytes).ok()
    }

    fn collect_matching_lines(&mut self, file: &FileEntry, content: &str) {
        let room_left = self.limits.max_hits.saturating_sub(self.hits.len());
        let lowercase_query = &self.lowercase_query;
        let matching = content
            .lines()
            .enumerate()
            .filter(|(_, line)| line.to_lowercase().contains(lowercase_query))
            .take(room_left)
            .map(|(idx, line)| SearchHit {
                name: file.name.clone(),
                path: file.path.clone(),
                line: idx + 1,
                preview: line.trim().chars().take(SEARCH_PREVIEW_CHARS).collect(),
            });
        self.hits.extend(matching);
    }
}

#[must_use]
pub fn search_files(files: &[FileEntry], query: &str, limits: SearchLimits) -> Vec<SearchHit> {
    let lowercase_query = query.trim().to_lowercase();
    if lowercase_query.is_empty() {
        return Vec::new();
    }
    let mut search = ProjectSearch {
        lowercase_query,
        limits,
        deadline: Instant::now().checked_add(limits.max_duration),
        bytes_left_to_read: limits.max_total_bytes,
        hits: Vec::new(),
    };
    let _stopped_early_or_searched_all = files.iter().try_for_each(|file| search.search_file(file));
    search.hits
}

#[must_use]
pub fn search_folder(root: &Path, query: &str) -> Vec<SearchHit> {
    let Some(root) = canonicalize_existing(root).filter(|canon| canon.is_dir()) else {
        return Vec::new();
    };
    if query.trim().is_empty() {
        return Vec::new();
    }
    let (files, _) = list_markdown(&root, WalkLimits::default());
    search_files(&files, query, SearchLimits::default())
}

pub const LISTING_TTL: Duration = Duration::from_secs(10);

#[derive(Debug, Default)]
pub struct ListingCache(Mutex<Option<(PathBuf, Instant, Vec<FileEntry>)>>);

impl ListingCache {
    pub fn store(&self, root: &Path, files: &[FileEntry], now: Instant) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) =
            Some((root.to_path_buf(), now, files.to_vec()));
    }

    #[must_use]
    pub fn fresh(&self, root: &Path, now: Instant) -> Option<Vec<FileEntry>> {
        let slot = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let (cached_root, at, files) = slot.as_ref()?;
        (cached_root == root && now.saturating_duration_since(*at) < LISTING_TTL)
            .then(|| files.clone())
    }

    pub fn clear(&self) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = None;
    }
}

fn with_scope_locked_only_for<T>(
    scope: &Mutex<AuthorizedScope>,
    use_scope: impl FnOnce(&mut AuthorizedScope) -> T,
) -> Result<T, ScopeError> {
    let mut locked = scope.lock().map_err(|_| ScopeError::AccessDenied)?;
    Ok(use_scope(&mut locked))
}

fn refused_root_or_access_denied(path: &Path) -> ScopeError {
    if is_refused_root(path) {
        return ScopeError::RefusedRoot;
    }
    ScopeError::AccessDenied
}

fn open_folder_target(
    scope: &Mutex<AuthorizedScope>,
    path: &Path,
) -> Result<InitialTarget, ScopeError> {
    let canon = with_scope_locked_only_for(scope, |s| s.allow_dir(path))?
        .ok_or_else(|| refused_root_or_access_denied(path))?;
    Ok(InitialTarget::Folder(build_folder_payload(&canon)))
}

fn open_file_target(
    scope: &Mutex<AuthorizedScope>,
    path: &Path,
) -> Result<InitialTarget, ScopeError> {
    let canon = with_scope_locked_only_for(scope, |s| s.allow_file(path))?
        .ok_or(ScopeError::AccessDenied)?;
    let auth = with_scope_locked_only_for(scope, |s| s.authorize_read(&canon))?
        .ok_or(ScopeError::AccessDenied)?;
    let content = read_verified(&auth)?;
    Ok(InitialTarget::File(FilePayload {
        name: file_name_of(path),
        path: canon.to_string_lossy().into_owned(),
        content,
    }))
}

pub fn open_target(
    scope: &Mutex<AuthorizedScope>,
    path: &Path,
) -> Result<InitialTarget, ScopeError> {
    if path.is_dir() {
        return open_folder_target(scope, path);
    }
    if !path.is_file() {
        return Err(ScopeError::Io(io::Error::from(io::ErrorKind::NotFound)));
    }
    open_file_target(scope, path)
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
    use crate::test_util::temp_dir;
    use tempfile::TempDir;

    #[test]
    fn search_reads_utf16_files_and_skips_undecodable_ones() {
        let root_dir = temp_dir("search-encodings");
        let root = root_dir.path();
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

        let hits = search_folder(root, "needle");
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
        let root_dir = temp_dir("collect");
        let root = root_dir.path();
        fs::create_dir_all(root.join("docs")).unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::create_dir_all(root.join("target")).unwrap();
        fs::write(root.join("README.md"), "# Hello").unwrap();
        fs::write(root.join("docs/guide.markdown"), "# Guide").unwrap();
        fs::write(root.join("docs/ignore.txt"), "skip").unwrap();
        fs::write(root.join(".git/HEAD.md"), "skip").unwrap();
        fs::write(root.join("target/out.md"), "skip").unwrap();

        let payload = build_folder_payload(root);
        let names: Vec<&str> = payload.files.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, vec!["README.md", "docs/guide.markdown"]);
    }

    #[test]
    fn searches_across_project_case_insensitively() {
        let root_dir = temp_dir("search");
        let root = root_dir.path();
        fs::write(root.join("a.md"), "First line\nWCAG AA Contrast\n").unwrap();
        fs::write(root.join("b.md"), "no match here\n").unwrap();

        let hits = search_folder(root, "wcag aa");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].name, "a.md");
        assert_eq!(hits[0].line, 2);
        assert!(hits[0].preview.contains("WCAG AA"));
    }

    #[test]
    fn file_entry_is_the_name_and_path_studio_reads() {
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

        let root_dir = temp_dir("sym-scan-root");
        let root = root_dir.path();
        let outside_dir = temp_dir("sym-scan-out");
        let outside = outside_dir.path();
        fs::write(root.join("ok.md"), "# Safe\nsafeneedle\n").unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::write(root.join(".git/HEAD.md"), "hiddenneedle\n").unwrap();
        fs::write(outside.join("secret.md"), "outsideneedle\n").unwrap();

        symlink(outside, root.join("outdir")).unwrap();
        symlink(outside.join("secret.md"), root.join("filelink.md")).unwrap();
        symlink(root.join(".git"), root.join("gitlink")).unwrap();

        let payload = build_folder_payload(root);
        let names: Vec<&str> = payload.files.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, vec!["ok.md"]);

        assert_eq!(search_folder(root, "outsideneedle"), Vec::new());
        assert_eq!(search_folder(root, "hiddenneedle"), Vec::new());
        let safe_hits = search_folder(root, "safeneedle");
        assert_eq!(safe_hits.len(), 1);
        assert_eq!(safe_hits[0].name, "ok.md");
    }

    #[cfg(unix)]
    #[test]
    fn search_never_reads_through_a_folder_swapped_for_a_symlink_after_the_listing() {
        use std::os::unix::fs::symlink;

        let root_dir = temp_dir("search-swap-root");
        let root = root_dir.path();
        let outside_dir = temp_dir("search-swap-out");
        let outside = outside_dir.path();
        let sub = root.join("sub");
        fs::create_dir_all(&sub).unwrap();
        fs::write(sub.join("doc.md"), "# Inside\ninsideneedle\n").unwrap();
        fs::write(outside.join("doc.md"), "# Outside\noutsideneedle\n").unwrap();

        let (files, _) = list_markdown(root, WalkLimits::default());
        assert_eq!(
            hit_names(search_files(
                &files,
                "insideneedle",
                SearchLimits::default()
            )),
            ["sub/doc.md"]
        );

        fs::rename(&sub, root.join("sub_moved")).unwrap();
        symlink(outside, &sub).unwrap();

        assert_eq!(
            search_files(&files, "outsideneedle", SearchLimits::default()),
            Vec::new(),
            "a listed path whose folder became a symlink must not leak the outside file into a preview"
        );
    }

    #[test]
    fn listing_enforces_max_files_cap() {
        const MAX_FILES: usize = 300;
        assert_eq!(WalkLimits::default().max_markdown_files, MAX_FILES);
        let root_dir = temp_dir("max-files");
        let root = root_dir.path();
        for idx in 0..(MAX_FILES + 20) {
            fs::write(root.join(format!("f{idx:03}.md")), "# Doc\n").unwrap();
        }

        let payload = build_folder_payload(root);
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
        let root_dir = temp_dir("max-hits");
        let root = root_dir.path();
        let lines = "match needle line\n".repeat(MAX_HITS / 2 + 15);
        fs::write(root.join("a.md"), &lines).unwrap();
        fs::write(root.join("b.md"), &lines).unwrap();

        let hits = search_folder(root, "needle");
        assert_eq!(hits.len(), MAX_HITS);
        assert_eq!(search_folder(root, "   "), Vec::new());
        assert_eq!(search_folder(&root.join("a.md"), "needle"), Vec::new());
    }

    #[cfg(unix)]
    #[test]
    fn collect_and_search_terminate_on_symlink_directory_cycle() {
        use std::os::unix::fs::symlink;

        let root_dir = temp_dir("sym-cycle");
        let root = root_dir.path();
        let sub = root.join("a");
        fs::create_dir_all(&sub).unwrap();
        fs::write(sub.join("doc.md"), "# Cycle\ncycleneedle\n").unwrap();
        symlink(&sub, sub.join("loop")).unwrap();
        symlink(root, root.join("self_loop")).unwrap();

        let payload = build_folder_payload(root);
        let names: Vec<&str> = payload.files.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, vec!["a/doc.md"]);

        let hits = search_folder(root, "cycleneedle");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].name, "a/doc.md");
    }

    #[test]
    fn open_target_opens_an_existing_directory_as_a_folder_and_grants_it() {
        let root_dir = temp_dir("init-target-dir");
        let root = root_dir.path();
        fs::write(root.join("guide.md"), "# Guide\n").unwrap();
        let scope = Mutex::new(AuthorizedScope::default());
        let target = open_target(&scope, root).expect("an existing directory opens as a folder");
        let InitialTarget::Folder(payload) = target else {
            panic!("expected InitialTarget::Folder");
        };
        assert_eq!(
            payload.root,
            dunce::canonicalize(root).unwrap().to_string_lossy()
        );
        let names: Vec<&str> = payload.files.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, vec!["guide.md"]);
        assert!(!payload.truncated);
        assert!(scope.lock().unwrap().is_dir_allowed(root));
    }

    #[test]
    fn open_target_opens_an_existing_file_and_grants_that_file_only() {
        let root_dir = temp_dir("init-target-file");
        let root = root_dir.path();
        let doc = root.join("guide.md");
        fs::write(&doc, "# Guide\n").unwrap();
        let scope = Mutex::new(AuthorizedScope::default());
        let target = open_target(&scope, &doc).expect("an existing file opens as a file");
        let InitialTarget::File(payload) = target else {
            panic!("expected InitialTarget::File");
        };
        assert_eq!(payload.name, "guide.md");
        assert_eq!(
            payload.path,
            dunce::canonicalize(&doc).unwrap().to_string_lossy()
        );
        assert_eq!(payload.content, "# Guide\n");
        assert!(scope.lock().unwrap().is_file_allowed_read(&doc));
        assert!(!scope.lock().unwrap().is_dir_allowed(root));
    }

    #[test]
    fn open_target_grants_an_explicitly_opened_dotfile_as_an_individual_file() {
        let root_dir = temp_dir("init-target-dot");
        let root = root_dir.path();
        let dot = root.join(".env.md");
        fs::write(&dot, "# Explicit Dot\n").unwrap();
        let scope = Mutex::new(AuthorizedScope::default());
        assert!(matches!(
            open_target(&scope, &dot),
            Ok(InitialTarget::File(ref f)) if f.content == "# Explicit Dot\n"
        ));
        assert!(scope.lock().unwrap().is_file_allowed_read(&dot));
    }

    #[test]
    fn open_target_refuses_a_whole_drive_with_a_reason_the_user_can_act_on() {
        let scope = Mutex::new(AuthorizedScope::default());
        assert!(matches!(
            open_target(&scope, Path::new("/")),
            Err(ScopeError::RefusedRoot)
        ));
        assert!(!scope.lock().unwrap().is_dir_allowed(Path::new("/")));
    }

    #[test]
    fn open_target_reports_a_missing_path_as_not_found_and_grants_nothing() {
        let root_dir = temp_dir("init-target-missing");
        let root = root_dir.path();
        let missing = root.join("missing.md");
        let scope = Mutex::new(AuthorizedScope::default());
        assert!(matches!(
            open_target(&scope, &missing),
            Err(ScopeError::Io(ref e)) if e.kind() == io::ErrorKind::NotFound
        ));
        assert!(!scope.lock().unwrap().is_file_allowed_write(&missing));
    }

    fn limits() -> WalkLimits {
        WalkLimits {
            max_markdown_files: 1000,
            max_dir_levels_below_root: 16,
            max_dir_entries_examined: 1000,
            max_duration: Duration::from_secs(30),
        }
    }

    #[test]
    fn walk_stops_at_the_entry_budget_and_says_so() {
        let root_dir = temp_dir("walk-entries");
        let root = root_dir.path();
        for idx in 0..40 {
            fs::write(root.join(format!("noise{idx:02}.bin")), "x").unwrap();
        }
        fs::write(root.join("zz.md"), "# Late\n").unwrap();
        let (files, truncated) = list_markdown(
            root,
            WalkLimits {
                max_dir_entries_examined: 10,
                ..limits()
            },
        );
        assert!(truncated);
        assert!(files.len() <= 1);
        let (files, truncated) = list_markdown(root, limits());
        assert!(!truncated);
        assert_eq!(files.len(), 1);
    }

    #[test]
    fn walk_stops_below_the_depth_limit_and_says_so() {
        let root_dir = temp_dir("walk-depth");
        let root = root_dir.path();
        fs::create_dir_all(root.join("a/b/c")).unwrap();
        fs::write(root.join("a/top.md"), "# Top\n").unwrap();
        fs::write(root.join("a/b/c/deep.md"), "# Deep\n").unwrap();
        let (files, truncated) = list_markdown(
            root,
            WalkLimits {
                max_dir_levels_below_root: 1,
                ..limits()
            },
        );
        let names: Vec<&str> = files.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, vec!["a/top.md"]);
        assert!(truncated);
        let (files, truncated) = list_markdown(root, limits());
        assert_eq!(files.len(), 2);
        assert!(!truncated);
    }

    #[test]
    fn walk_stops_at_the_time_limit_and_says_so() {
        let root_dir = temp_dir("walk-time");
        let root = root_dir.path();
        fs::write(root.join("a.md"), "# A\n").unwrap();
        let (files, truncated) = list_markdown(
            root,
            WalkLimits {
                max_duration: Duration::ZERO,
                ..limits()
            },
        );
        assert_eq!(files, Vec::new());
        assert!(truncated);
    }

    fn search_budget_fixture() -> (TempDir, Vec<FileEntry>) {
        let root = temp_dir("search-bytes");
        fs::write(root.path().join("a.md"), "needle small\n").unwrap();
        fs::write(
            root.path().join("b.md"),
            format!("needle big\n{}", "x".repeat(200)),
        )
        .unwrap();
        fs::write(root.path().join("c.md"), "needle after\n").unwrap();
        let (files, _) = list_markdown(root.path(), limits());
        (root, files)
    }

    const B_MD_OVER_THE_PER_FILE_CAP: SearchLimits = SearchLimits {
        max_hits: 100,
        max_file_bytes: 100,
        max_total_bytes: 1000,
        max_duration: Duration::from_secs(30),
    };

    fn hit_names(hits: Vec<SearchHit>) -> Vec<String> {
        hits.into_iter().map(|h| h.name).collect()
    }

    #[test]
    fn search_skips_a_file_over_the_per_file_cap_and_goes_on() {
        let (_root, files) = search_budget_fixture();
        assert_eq!(
            hit_names(search_files(&files, "needle", B_MD_OVER_THE_PER_FILE_CAP)),
            ["a.md", "c.md"]
        );
    }

    #[test]
    fn search_stops_when_its_total_byte_budget_runs_out() {
        let (_root, files) = search_budget_fixture();
        let budget_runs_out_after_a_md = SearchLimits {
            max_total_bytes: 20,
            ..B_MD_OVER_THE_PER_FILE_CAP
        };
        assert_eq!(
            hit_names(search_files(&files, "needle", budget_runs_out_after_a_md)),
            ["a.md"]
        );
    }

    #[test]
    fn search_finds_nothing_once_its_time_is_up() {
        let (_root, files) = search_budget_fixture();
        let timed_out = SearchLimits {
            max_duration: Duration::ZERO,
            ..B_MD_OVER_THE_PER_FILE_CAP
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

        let root_dir = temp_dir("walk-non-utf8");
        let root = root_dir.path();
        fs::write(root.join(OsStr::from_bytes(b"a\xff.md")), "# Lossy\n").unwrap();
        fs::write(root.join("b.md"), "# Fine\n").unwrap();
        let (files, _) = list_markdown(root, limits());
        let names: Vec<&str> = files.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, vec!["b.md"]);
    }
}

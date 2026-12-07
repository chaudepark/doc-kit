use crate::scope::{is_hidden_name, read_verified, AuthorizedScope};
use serde::Serialize;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct FilePayload {
    pub name: String,
    pub path: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct SavedFile {
    pub name: String,
    pub path: String,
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

const MAX_FILES: usize = 300;
const MAX_HITS: usize = 120;

#[must_use]
pub fn file_name_of(p: &Path) -> String {
    p.file_name().map_or_else(
        || "untitled.md".to_string(),
        |s| s.to_string_lossy().into_owned(),
    )
}

pub fn collect_md(root: &Path, dir: &Path, out: &mut Vec<FileEntry>) {
    if out.len() >= MAX_FILES {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut items: Vec<(PathBuf, fs::FileType, OsString)> = entries
        .filter_map(|e| {
            let entry = e.ok()?;
            let ft = entry.file_type().ok()?;
            Some((entry.path(), ft, entry.file_name()))
        })
        .collect();
    items.sort_by(|a, b| a.0.cmp(&b.0));
    for (p, ft, fname) in items {
        if out.len() >= MAX_FILES {
            break;
        }
        // Never follow symlinked files or directories during workspace scan
        if ft.is_symlink() {
            continue;
        }
        if is_hidden_name(&fname)
            || fname.to_str().is_some_and(|s| {
                matches!(
                    s.to_ascii_lowercase().as_str(),
                    "node_modules" | "target" | "dist"
                )
            })
        {
            continue;
        }
        if ft.is_dir() {
            collect_md(root, &p, out);
        } else if ft.is_file()
            && matches!(
                p.extension()
                    .and_then(|s| s.to_str())
                    .map(str::to_ascii_lowercase)
                    .as_deref(),
                Some("md" | "markdown")
            )
        {
            let rel = p
                .strip_prefix(root)
                .unwrap_or(&p)
                .to_string_lossy()
                .replace('\\', "/");
            out.push(FileEntry {
                name: rel,
                path: p.to_string_lossy().into_owned(),
            });
        }
    }
}

#[must_use]
pub fn build_folder_payload(root: &Path) -> FolderPayload {
    let mut files = Vec::new();
    collect_md(root, root, &mut files);
    FolderPayload {
        name: file_name_of(root),
        root: root.to_string_lossy().into_owned(),
        files,
    }
}

#[must_use]
pub fn search_folder(root: &Path, query: &str) -> Vec<SearchHit> {
    let q = query.trim().to_lowercase();
    if q.is_empty() || !root.is_dir() {
        return Vec::new();
    }
    let mut files = Vec::new();
    collect_md(root, root, &mut files);
    let mut hits = Vec::new();
    for f in files {
        if hits.len() >= MAX_HITS {
            break;
        }
        let Ok(meta) = fs::symlink_metadata(&f.path) else {
            continue;
        };
        if meta.file_type().is_symlink() || !meta.is_file() {
            continue;
        }
        let Ok(content) = fs::read_to_string(&f.path) else {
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
                if hits.len() >= MAX_HITS {
                    break;
                }
            }
        }
    }
    hits
}

/// Authorize an initial CLI or OS-opened path and build its [`InitialTarget`] payload.
pub fn initial_target_from_path(path: &Path, scope: &mut AuthorizedScope) -> Option<InitialTarget> {
    if path.is_dir() {
        let canon = scope.allow_dir(path)?;
        return Some(InitialTarget::Folder(build_folder_payload(&canon)));
    }
    if path.is_file() {
        let canon = scope.allow_file(path)?;
        let auth = scope.authorize_read(&canon)?;
        let content = read_verified(&auth).ok()?;
        return Some(InitialTarget::File(FilePayload {
            name: file_name_of(path),
            path: canon.to_string_lossy().into_owned(),
            content,
        }));
    }
    None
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
    fn collect_md_enforces_max_files_cap() {
        let root = temp_dir("max-files");
        for idx in 0..(MAX_FILES + 20) {
            fs::write(root.join(format!("f{idx:03}.md")), "# Doc\n").unwrap();
        }

        let payload = build_folder_payload(&root);
        assert_eq!(payload.files.len(), MAX_FILES);
        assert_eq!(payload.files.first().unwrap().name, "f000.md");
        assert_eq!(
            payload.files.last().unwrap().name,
            format!("f{:03}.md", MAX_FILES - 1)
        );
    }

    #[test]
    fn search_folder_enforces_max_hits_cap_and_empty_inputs() {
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
    fn initial_target_from_path_handles_files_folders_dotfiles_and_missing() {
        let root = temp_dir("init-target");
        let doc = root.join("guide.md");
        let dot = root.join(".env.md");
        let missing = root.join("missing.md");
        fs::write(&doc, "# Guide\n").unwrap();
        fs::write(&dot, "# Explicit Dot\n").unwrap();

        let mut dir_scope = AuthorizedScope::default();
        let folder_target = initial_target_from_path(&root, &mut dir_scope)
            .expect("existing directory should yield InitialTarget::Folder");
        match folder_target {
            InitialTarget::Folder(payload) => {
                assert_eq!(
                    payload.root,
                    fs::canonicalize(&root).unwrap().to_string_lossy()
                );
                let names: Vec<&str> = payload.files.iter().map(|f| f.name.as_str()).collect();
                assert_eq!(names, vec!["guide.md"]);
            }
            InitialTarget::File(_) => panic!("expected InitialTarget::Folder"),
        }
        assert!(dir_scope.is_dir_allowed(&root));

        let mut file_scope = AuthorizedScope::default();
        let file_target = initial_target_from_path(&doc, &mut file_scope)
            .expect("existing file should yield InitialTarget::File");
        match file_target {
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
        assert!(file_scope.is_file_allowed_read(&doc));
        assert!(!file_scope.is_dir_allowed(&root));

        // Explicitly opened dotfile is authorized as an individual file
        let mut dot_scope = AuthorizedScope::default();
        let dot_target = initial_target_from_path(&dot, &mut dot_scope)
            .expect("explicitly opened dotfile should yield InitialTarget::File");
        assert!(
            matches!(dot_target, InitialTarget::File(ref f) if f.content == "# Explicit Dot\n")
        );
        assert!(dot_scope.is_file_allowed_read(&dot));

        // Non-existent path returns None without authorizing anything
        let mut missing_scope = AuthorizedScope::default();
        assert!(initial_target_from_path(&missing, &mut missing_scope).is_none());
        assert!(!missing_scope.is_file_allowed_write(&missing));
    }
}

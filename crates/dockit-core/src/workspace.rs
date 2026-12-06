use serde::Serialize;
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
    let mut paths: Vec<PathBuf> = entries.filter_map(|e| e.ok().map(|x| x.path())).collect();
    paths.sort();
    for p in paths {
        if out.len() >= MAX_FILES {
            break;
        }
        let fname = p.file_name().and_then(|s| s.to_str()).unwrap_or("");
        if fname.starts_with('.') || matches!(fname, "node_modules" | "target" | "dist") {
            continue;
        }
        if p.is_dir() {
            collect_md(root, &p, out);
        } else if matches!(
            p.extension()
                .and_then(|s| s.to_str())
                .map(str::to_ascii_lowercase)
                .as_deref(),
            Some("md" | "markdown")
        ) {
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

pub fn js_json<T: Serialize>(value: &T) -> Option<String> {
    serde_json::to_string(value).ok().map(|s| {
        s.replace('\u{2028}', "\\u2028")
            .replace('\u{2029}', "\\u2029")
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        let dir = std::env::temp_dir().join(format!("dockit-core-{tag}-{nanos}"));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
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

        let _ = fs::remove_dir_all(&root);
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

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn escapes_js_line_separators() {
        let escaped = js_json(&"a\u{2028}b\u{2029}c").unwrap();
        assert!(escaped.contains("\\u2028"));
        assert!(escaped.contains("\\u2029"));
    }
}

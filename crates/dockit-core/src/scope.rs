use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};

/// Explicit least-privilege filesystem allowlist for `doc-kit Studio`.
///
/// Only folders and files explicitly selected by the user through OS-native dialogs,
/// OS-native drag-and-drop, macOS Dock drops, or CLI arguments are authorized.
/// Any hidden dotfile/dotdir (`.env`, `.ssh`, `.aws`, `.git`, etc.) or path outside
/// the authorized set is unconditionally denied.
#[derive(Default, Debug)]
pub struct AuthorizedScope {
    roots: Vec<PathBuf>,
    files: HashSet<PathBuf>,
}

fn has_hidden_component(p: &Path) -> bool {
    p.components().any(|c| match c {
        Component::Normal(name) => name.to_str().is_some_and(|s| s.starts_with('.')),
        _ => false,
    })
}

fn canonicalize_existing(p: &Path) -> Option<PathBuf> {
    std::fs::canonicalize(p).ok()
}

fn canonicalize_write_target(p: &Path) -> Option<PathBuf> {
    if p.exists() {
        return canonicalize_existing(p);
    }
    let parent = p.parent()?;
    let file_name = p.file_name()?;
    let canon_parent = canonicalize_existing(parent)?;
    Some(canon_parent.join(file_name))
}

impl AuthorizedScope {
    pub fn allow_dir(&mut self, dir: &Path) {
        if let Some(canon) = canonicalize_existing(dir) {
            if canon.is_dir() && !self.roots.contains(&canon) {
                self.roots.push(canon);
            }
        }
    }

    pub fn allow_file(&mut self, file: &Path) {
        if let Some(canon) = canonicalize_write_target(file) {
            self.files.insert(canon);
        }
    }

    #[must_use]
    pub fn is_dir_allowed(&self, dir: &Path) -> bool {
        let Some(canon) = canonicalize_existing(dir) else {
            return false;
        };
        if !canon.is_dir() {
            return false;
        }
        self.roots.iter().any(|r| canon.starts_with(r))
    }

    #[must_use]
    pub fn is_file_allowed_read(&self, file: &Path) -> bool {
        let Some(canon) = canonicalize_existing(file) else {
            return false;
        };
        if !canon.is_file() {
            return false;
        }
        if self.files.contains(&canon) {
            return true;
        }
        self.roots.iter().any(|root| {
            canon
                .strip_prefix(root)
                .is_ok_and(|rel| !has_hidden_component(rel))
        })
    }

    #[must_use]
    pub fn is_file_allowed_write(&self, file: &Path) -> bool {
        let Some(canon) = canonicalize_write_target(file) else {
            return false;
        };
        if self.files.contains(&canon) {
            return true;
        }
        self.roots.iter().any(|root| {
            canon
                .strip_prefix(root)
                .is_ok_and(|rel| !has_hidden_component(rel))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        let dir = std::env::temp_dir().join(format!("dockit-scope-{tag}-{nanos}"));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn allows_files_inside_authorized_root_and_denies_outside_or_dotfiles() {
        let root = temp_dir("allowed");
        let outside = temp_dir("outside");
        let doc = root.join("guide.md");
        let env_file = root.join(".env");
        let git_dir = root.join(".git");
        fs::create_dir_all(&git_dir).unwrap();
        let git_cfg = git_dir.join("config");
        let secret = outside.join("secret.md");

        fs::write(&doc, "# Guide").unwrap();
        fs::write(&env_file, "TOKEN=secret").unwrap();
        fs::write(&git_cfg, "[core]").unwrap();
        fs::write(&secret, "confidential").unwrap();

        let mut scope = AuthorizedScope::default();
        scope.allow_dir(&root);

        assert!(scope.is_dir_allowed(&root));
        assert!(scope.is_file_allowed_read(&doc));
        assert!(scope.is_file_allowed_write(&doc));
        assert!(scope.is_file_allowed_write(&root.join("new.md")));

        // Outside paths, traversal, and hidden dotfiles must be denied
        assert!(!scope.is_file_allowed_read(&secret));
        assert!(!scope.is_file_allowed_write(&secret));
        assert!(!scope.is_file_allowed_read(&root.join("../outside/secret.md")));
        assert!(!scope.is_file_allowed_read(&env_file));
        assert!(!scope.is_file_allowed_read(&git_cfg));
        assert!(!scope.is_dir_allowed(&outside));

        // Explicitly picked individual file becomes allowed
        scope.allow_file(&secret);
        assert!(scope.is_file_allowed_read(&secret));
        assert!(scope.is_file_allowed_write(&secret));

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }
}

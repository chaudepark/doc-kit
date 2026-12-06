use std::collections::HashSet;
use std::ffi::OsStr;
use std::fmt;
use std::fs::{self, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};

/// Explicit least-privilege filesystem allowlist for `doc-kit Studio`.
///
/// Only folders and files explicitly selected by the user through OS-native dialogs,
/// OS-native drag-and-drop, macOS Dock drops, or CLI arguments are authorized.
/// Any hidden dotfile/dotdir (`.env`, `.ssh`, `.aws`, `.git`, etc.), symlink write
/// target (including dangling symlinks), or path outside the authorized set is
/// unconditionally denied.
#[derive(Default, Debug)]
pub struct AuthorizedScope {
    roots: Vec<PathBuf>,
    files: HashSet<PathBuf>,
}

/// Canonicalized path token produced only by [`AuthorizedScope`] checks.
///
/// The inner [`PathBuf`] is private so callers outside `dockit_core::scope` cannot
/// construct an `AuthorizedPath` without passing through scope authorization.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuthorizedPath(PathBuf);

impl AuthorizedPath {
    #[must_use]
    pub fn as_path(&self) -> &Path {
        &self.0
    }

    #[must_use]
    pub fn into_path_buf(self) -> PathBuf {
        self.0
    }
}

/// Errors returned by scope-verified filesystem operations.
#[derive(Debug)]
pub enum ScopeError {
    AccessDenied,
    Io(io::Error),
}

impl fmt::Display for ScopeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::AccessDenied => {
                f.write_str("Access denied: path is outside authorized workspace")
            }
            Self::Io(err) => err.fmt(f),
        }
    }
}

impl std::error::Error for ScopeError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::AccessDenied => None,
            Self::Io(err) => Some(err),
        }
    }
}

impl From<io::Error> for ScopeError {
    fn from(err: io::Error) -> Self {
        Self::Io(err)
    }
}

pub(crate) fn is_hidden_name(name: &OsStr) -> bool {
    name.as_encoded_bytes().first() == Some(&b'.')
}

fn has_hidden_component(p: &Path) -> bool {
    p.components().any(|c| match c {
        Component::Normal(name) => is_hidden_name(name),
        _ => false,
    })
}

fn canonicalize_existing(p: &Path) -> Option<PathBuf> {
    fs::canonicalize(p).ok()
}

fn canonicalize_new_file(p: &Path) -> Option<PathBuf> {
    let Component::Normal(file_name) = p.components().next_back()? else {
        return None;
    };
    let parent = p.parent()?;
    let canon_parent = canonicalize_existing(parent)?;
    if !canon_parent.is_dir() {
        return None;
    }
    Some(canon_parent.join(file_name))
}

/// Resolve a write target while unconditionally rejecting any final-component symlink
/// (including dangling symlinks) and directories.
fn canonicalize_write_target(p: &Path) -> Option<PathBuf> {
    match fs::symlink_metadata(p) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || meta.is_dir() {
                return None;
            }
            canonicalize_existing(p)
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => canonicalize_new_file(p),
        Err(_) => None,
    }
}

/// Resolve an explicitly user-selected file path for [`AuthorizedScope::allow_file`].
///
/// Existing symlinks to regular files are resolved to their canonical target so
/// user-opened symlinked documents remain editable via their canonical path;
/// dangling symlinks and directories are rejected.
fn canonicalize_explicit_file(p: &Path) -> Option<PathBuf> {
    match fs::symlink_metadata(p) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                let canon = canonicalize_existing(p)?;
                return canon.is_file().then_some(canon);
            }
            if meta.is_dir() {
                return None;
            }
            canonicalize_existing(p)
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => canonicalize_new_file(p),
        Err(_) => None,
    }
}

#[cfg(unix)]
fn same_file_identity(before: &fs::Metadata, after: &fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    before.dev() == after.dev() && before.ino() == after.ino()
}

#[cfg(not(unix))]
fn same_file_identity(_before: &fs::Metadata, _after: &fs::Metadata) -> bool {
    // Non-Unix platforms (e.g. Windows) do not expose stable dev/ino in std without
    // extra crates or unsafe code; callers still verify symlink_metadata + canonicalize.
    true
}

fn verify_parent_canonical(canon: &Path) -> bool {
    let Some(parent) = canon.parent() else {
        return false;
    };
    canonicalize_existing(parent).as_deref() == Some(parent)
}

/// Read an already-authorized canonical path while checking that the final entry is
/// not a symlink, matches its pre-open identity (on Unix), and its parent still
/// canonicalizes to the authorized parent directory.
///
/// # Errors
/// Returns [`ScopeError::AccessDenied`] if verification fails, or [`ScopeError::Io`] on I/O failure.
pub fn read_verified(authorized: &AuthorizedPath) -> Result<String, ScopeError> {
    let canon = authorized.as_path();
    let before = fs::symlink_metadata(canon)?;
    if before.file_type().is_symlink() || !before.is_file() {
        return Err(ScopeError::AccessDenied);
    }
    let mut file = fs::File::open(canon)?;
    let after = file.metadata()?;
    if !after.is_file() || !same_file_identity(&before, &after) || !verify_parent_canonical(canon) {
        return Err(ScopeError::AccessDenied);
    }
    let mut content = String::new();
    file.read_to_string(&mut content)?;
    Ok(content)
}

/// Write UTF-8 text to an already-authorized canonical path without following final-component
/// symlinks (using `create_new` for new files and verifying identity + canonical parent before
/// writing or truncating).
///
/// # Errors
/// Returns [`ScopeError::AccessDenied`] if verification fails, or [`ScopeError::Io`] on I/O failure.
pub fn write_verified(authorized: &AuthorizedPath, content: &str) -> Result<(), ScopeError> {
    let canon = authorized.as_path();
    match fs::symlink_metadata(canon) {
        Err(err) if err.kind() == io::ErrorKind::NotFound => {
            let mut file = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(canon)?;
            if !verify_parent_canonical(canon) {
                return Err(ScopeError::AccessDenied);
            }
            let on_disk = fs::symlink_metadata(canon)?;
            let opened = file.metadata()?;
            if on_disk.file_type().is_symlink()
                || !on_disk.is_file()
                || !opened.is_file()
                || !same_file_identity(&on_disk, &opened)
            {
                return Err(ScopeError::AccessDenied);
            }
            file.write_all(content.as_bytes())?;
            Ok(())
        }
        Ok(before) => {
            if before.file_type().is_symlink() || !before.is_file() {
                return Err(ScopeError::AccessDenied);
            }
            let mut file = OpenOptions::new().write(true).open(canon)?;
            let after = file.metadata()?;
            if !after.is_file()
                || !same_file_identity(&before, &after)
                || !verify_parent_canonical(canon)
            {
                return Err(ScopeError::AccessDenied);
            }
            file.set_len(0)?;
            file.write_all(content.as_bytes())?;
            Ok(())
        }
        Err(err) => Err(ScopeError::Io(err)),
    }
}

impl AuthorizedScope {
    pub fn allow_dir(&mut self, dir: &Path) -> Option<PathBuf> {
        let canon = canonicalize_existing(dir)?;
        if !canon.is_dir() {
            return None;
        }
        if !self.roots.contains(&canon) {
            self.roots.push(canon.clone());
        }
        Some(canon)
    }

    pub fn allow_file(&mut self, file: &Path) -> Option<PathBuf> {
        let canon = canonicalize_explicit_file(file)?;
        self.files.insert(canon.clone());
        Some(canon)
    }

    #[must_use]
    pub fn authorize_dir(&self, dir: &Path) -> Option<AuthorizedPath> {
        let canon = canonicalize_existing(dir)?;
        if !canon.is_dir() {
            return None;
        }
        self.roots
            .iter()
            .any(|r| canon.starts_with(r))
            .then_some(AuthorizedPath(canon))
    }

    #[must_use]
    pub fn authorize_read(&self, file: &Path) -> Option<AuthorizedPath> {
        let canon = canonicalize_existing(file)?;
        if !canon.is_file() {
            return None;
        }
        if self.files.contains(&canon) {
            return Some(AuthorizedPath(canon));
        }
        self.roots
            .iter()
            .any(|root| {
                canon
                    .strip_prefix(root)
                    .is_ok_and(|rel| !has_hidden_component(rel))
            })
            .then_some(AuthorizedPath(canon))
    }

    #[must_use]
    pub fn authorize_write(&self, file: &Path) -> Option<AuthorizedPath> {
        let canon = canonicalize_write_target(file)?;
        if self.files.contains(&canon) {
            return Some(AuthorizedPath(canon));
        }
        self.roots
            .iter()
            .any(|root| {
                canon
                    .strip_prefix(root)
                    .is_ok_and(|rel| !has_hidden_component(rel))
            })
            .then_some(AuthorizedPath(canon))
    }

    #[must_use]
    pub fn is_dir_allowed(&self, dir: &Path) -> bool {
        self.authorize_dir(dir).is_some()
    }

    #[must_use]
    pub fn is_file_allowed_read(&self, file: &Path) -> bool {
        self.authorize_read(file).is_some()
    }

    #[must_use]
    pub fn is_file_allowed_write(&self, file: &Path) -> bool {
        self.authorize_write(file).is_some()
    }

    /// Authorize `path` for reading and read it via [`read_verified`].
    ///
    /// # Errors
    /// Returns [`ScopeError::AccessDenied`] or [`ScopeError::Io`].
    pub fn read_authorized_to_string(&self, path: &Path) -> Result<String, ScopeError> {
        let auth = self.authorize_read(path).ok_or(ScopeError::AccessDenied)?;
        read_verified(&auth)
    }

    /// Authorize `path` for writing and write `content` via [`write_verified`].
    ///
    /// # Errors
    /// Returns [`ScopeError::AccessDenied`] or [`ScopeError::Io`].
    pub fn write_authorized(&self, path: &Path, content: &str) -> Result<(), ScopeError> {
        let auth = self.authorize_write(path).ok_or(ScopeError::AccessDenied)?;
        write_verified(&auth, content)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        let dir =
            std::env::temp_dir().join(format!("dockit-scope-{tag}-{}-{nanos}", std::process::id()));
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

        // Verified read/write for existing and new files inside root
        assert_eq!(scope.read_authorized_to_string(&doc).unwrap(), "# Guide");
        scope.write_authorized(&doc, "# Updated").unwrap();
        assert_eq!(fs::read_to_string(&doc).unwrap(), "# Updated");
        let created = root.join("created.md");
        scope.write_authorized(&created, "# New").unwrap();
        assert_eq!(fs::read_to_string(&created).unwrap(), "# New");

        // Outside paths, traversal, and hidden dotfiles must be denied
        assert!(!scope.is_file_allowed_read(&secret));
        assert!(!scope.is_file_allowed_write(&secret));
        assert!(matches!(
            scope.write_authorized(&secret, "pwned"),
            Err(ScopeError::AccessDenied)
        ));
        assert!(!scope.is_file_allowed_read(&root.join("../outside/secret.md")));
        assert!(!scope.is_file_allowed_read(&env_file));
        assert!(!scope.is_file_allowed_write(&env_file));
        assert!(!scope.is_file_allowed_read(&git_cfg));
        assert!(!scope.is_dir_allowed(&outside));

        // Explicitly picked individual file becomes allowed
        let canon_secret = scope.allow_file(&secret).expect("allow explicit file");
        assert!(scope.is_file_allowed_read(&canon_secret));
        assert!(scope.is_file_allowed_write(&canon_secret));
        scope
            .write_authorized(&canon_secret, "updated secret")
            .unwrap();
        assert_eq!(fs::read_to_string(&secret).unwrap(), "updated secret");

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[cfg(unix)]
    #[test]
    fn denies_dangling_and_existing_symlink_writes_and_allows_explicit_symlink_target() {
        use std::os::unix::fs::symlink;

        let root = temp_dir("sym-root");
        let outside = temp_dir("sym-outside");
        let inside_real = root.join("real.md");
        fs::write(&inside_real, "# Real").unwrap();
        let outside_existing = outside.join("existing.md");
        fs::write(&outside_existing, "# Outside").unwrap();

        // Dangling symlinks pointing outside root and to root dotfile
        let outside_new = outside.join("pwned.md");
        let dangling_outside = root.join("dangling-out.md");
        symlink(&outside_new, &dangling_outside).unwrap();

        let root_dotfile = root.join(".env");
        let dangling_dotfile = root.join("dangling-dot.md");
        symlink(&root_dotfile, &dangling_dotfile).unwrap();

        // Symlinks to existing files (outside and inside)
        let link_outside = root.join("link-out.md");
        symlink(&outside_existing, &link_outside).unwrap();
        let link_inside = root.join("link-in.md");
        symlink(&inside_real, &link_inside).unwrap();

        let mut scope = AuthorizedScope::default();
        scope.allow_dir(&root);

        for bad in [
            &dangling_outside,
            &dangling_dotfile,
            &link_outside,
            &link_inside,
        ] {
            assert!(
                !scope.is_file_allowed_write(bad),
                "write should be denied for symlink {}",
                bad.display()
            );
            assert!(
                matches!(
                    scope.write_authorized(bad, "overwritten"),
                    Err(ScopeError::AccessDenied)
                ),
                "write_authorized should reject symlink {}",
                bad.display()
            );
        }
        assert!(
            !outside_new.exists(),
            "dangling symlink must not create outside file"
        );
        assert!(
            !root_dotfile.exists(),
            "dangling symlink must not create dotfile"
        );
        assert_eq!(fs::read_to_string(&outside_existing).unwrap(), "# Outside");
        assert_eq!(fs::read_to_string(&inside_real).unwrap(), "# Real");

        // Explicit allow_file rejects dangling symlink
        assert!(scope.allow_file(&dangling_outside).is_none());

        // Explicit allow_file on symlink to existing file authorizes its canonical target
        let canon = scope
            .allow_file(&link_outside)
            .expect("explicit symlink to existing file should authorize target");
        assert_eq!(canon, fs::canonicalize(&outside_existing).unwrap());
        assert_eq!(
            scope.read_authorized_to_string(&canon).unwrap(),
            "# Outside"
        );
        scope
            .write_authorized(&canon, "# Saved via canonical")
            .unwrap();
        assert_eq!(
            fs::read_to_string(&outside_existing).unwrap(),
            "# Saved via canonical"
        );

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[cfg(unix)]
    #[test]
    fn denies_io_when_parent_directory_is_swapped_to_symlink_after_authorization() {
        use std::os::unix::fs::symlink;

        let root = temp_dir("swap-root");
        let outside = temp_dir("swap-outside");
        let sub = root.join("sub");
        fs::create_dir_all(&sub).unwrap();
        let existing_in = sub.join("existing.md");
        fs::write(&existing_in, "# Inside").unwrap();
        let existing_out = outside.join("existing.md");
        fs::write(&existing_out, "# Outside secret").unwrap();

        let mut scope = AuthorizedScope::default();
        scope.allow_dir(&root);

        let auth_read = scope.authorize_read(&existing_in).unwrap();
        let auth_write_existing = scope.authorize_write(&existing_in).unwrap();
        let auth_write_new = scope.authorize_write(&sub.join("brand-new.md")).unwrap();

        // Simulate concurrent parent directory swap to a symlink pointing outside root
        let moved = root.join("sub_moved");
        fs::rename(&sub, &moved).unwrap();
        symlink(&outside, &sub).unwrap();

        assert!(matches!(
            read_verified(&auth_read),
            Err(ScopeError::AccessDenied)
        ));
        assert!(matches!(
            write_verified(&auth_write_existing, "pwned"),
            Err(ScopeError::AccessDenied)
        ));
        assert_eq!(
            fs::read_to_string(&existing_out).unwrap(),
            "# Outside secret"
        );
        assert!(matches!(
            write_verified(&auth_write_new, "pwned"),
            Err(ScopeError::AccessDenied)
        ));
        let outside_new = outside.join("brand-new.md");
        if outside_new.exists() {
            assert_eq!(fs::read_to_string(&outside_new).unwrap(), "");
        }

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }
}

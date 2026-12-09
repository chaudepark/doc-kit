use std::collections::HashSet;
use std::ffi::OsStr;
use std::fmt;
use std::fs::{self, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

/// Largest text file the desktop app opens (and project search reads).
pub const MAX_TEXT_FILE_BYTES: u64 = 8 * 1024 * 1024;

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
    /// A filesystem, volume or home root was offered as a workspace (see [`is_refused_root`]).
    RefusedRoot,
    /// The file is larger than the read cap (both in bytes).
    TooLarge {
        size: u64,
        limit: u64,
    },
    /// The bytes are neither UTF-8 nor BOM-marked UTF-16 (see [`decode_text`]).
    NotUtf8,
    Io(io::Error),
}

impl fmt::Display for ScopeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::AccessDenied => {
                f.write_str("Access denied: path is outside authorized workspace")
            }
            Self::RefusedRoot => f.write_str(
                "Refusing to open a whole drive, volume or home folder: open a folder inside it",
            ),
            Self::TooLarge { size, limit } => {
                const MB: u64 = 1024 * 1024;
                write!(
                    f,
                    "File is too large to open: {} MB (the limit is {} MB)",
                    size.div_ceil(MB),
                    limit / MB
                )
            }
            Self::NotUtf8 => f.write_str(
                "Cannot read this file: it is not UTF-8 or UTF-16 text (Shift_JIS and other legacy encodings are not converted). Save it as UTF-8 and open it again",
            ),
            Self::Io(err) => err.fmt(f),
        }
    }
}

impl std::error::Error for ScopeError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::AccessDenied | Self::RefusedRoot | Self::TooLarge { .. } | Self::NotUtf8 => None,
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

/// Extensions a workspace root grants access to: the documents Studio opens and saves.
/// Anything else under the root (`Makefile`, scripts, `package.json`, ...) stays out of reach
/// of the `WebView` unless the user picks that file explicitly.
const DOCUMENT_EXTENSIONS: [&str; 6] = ["md", "markdown", "txt", "html", "htm", "xml"];

fn has_document_extension(p: &Path) -> bool {
    p.extension().and_then(OsStr::to_str).is_some_and(|ext| {
        DOCUMENT_EXTENSIONS
            .iter()
            .any(|d| ext.eq_ignore_ascii_case(d))
    })
}

/// Whether `dir` is too broad to grant as a workspace: a filesystem or drive root, a mounted
/// volume's root, the user's home folder, or any folder that contains the home folder.
/// The user opens a folder inside it instead.
#[must_use]
pub fn is_refused_root(dir: &Path) -> bool {
    let Some(canon) = canonicalize_existing(dir) else {
        return false;
    };
    let home = std::env::home_dir()
        .filter(|h| !h.as_os_str().is_empty())
        .and_then(|h| canonicalize_existing(&h));
    refused_with_home(&canon, home.as_deref())
}

fn refused_with_home(canon: &Path, home: Option<&Path>) -> bool {
    let Some(parent) = canon.parent() else {
        return true;
    };
    home.is_some_and(|h| h.starts_with(canon)) || is_mount_point(canon, parent)
}

#[cfg(unix)]
fn is_mount_point(dir: &Path, parent: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    match (fs::metadata(dir), fs::metadata(parent)) {
        (Ok(d), Ok(p)) => d.dev() != p.dev(),
        _ => false,
    }
}

#[cfg(not(unix))]
fn is_mount_point(_dir: &Path, _parent: &Path) -> bool {
    // Drive roots have no parent and are refused above; std offers no volume identity here
    // without extra crates or unsafe code.
    false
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
/// Files over [`MAX_TEXT_FILE_BYTES`] are refused with [`ScopeError::TooLarge`].
///
/// # Errors
/// Returns [`ScopeError::AccessDenied`] if verification fails, [`ScopeError::TooLarge`] over the
/// size cap, or [`ScopeError::Io`] on I/O failure.
pub fn read_verified(authorized: &AuthorizedPath) -> Result<String, ScopeError> {
    read_verified_within(authorized, MAX_TEXT_FILE_BYTES)
}

fn read_verified_within(authorized: &AuthorizedPath, limit: u64) -> Result<String, ScopeError> {
    let canon = authorized.as_path();
    let before = fs::symlink_metadata(canon)?;
    if before.file_type().is_symlink() || !before.is_file() {
        return Err(ScopeError::AccessDenied);
    }
    let file = fs::File::open(canon)?;
    let after = file.metadata()?;
    if !after.is_file() || !same_file_identity(&before, &after) || !verify_parent_canonical(canon) {
        return Err(ScopeError::AccessDenied);
    }
    if after.len() > limit {
        return Err(ScopeError::TooLarge {
            size: after.len(),
            limit,
        });
    }
    let mut bytes = Vec::new();
    // The file may grow after the size check: never read past the cap.
    file.take(limit.saturating_add(1)).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err(ScopeError::TooLarge {
            size: bytes.len() as u64,
            limit,
        });
    }
    decode_text(bytes)
}

/// Decode a text file: UTF-8 (a UTF-8 BOM is kept, as `read_to_string` kept it), or UTF-16
/// marked by its byte-order mark (the mark is dropped). Anything else is refused with
/// [`ScopeError::NotUtf8`] rather than guessed at, so a `Shift_JIS` file is never shown, nor
/// saved back, as mojibake.
///
/// # Errors
/// Returns [`ScopeError::NotUtf8`] when the bytes are not valid UTF-8 or BOM-marked UTF-16.
pub fn decode_text(bytes: Vec<u8>) -> Result<String, ScopeError> {
    let utf16 = |body: &[u8], unit: fn([u8; 2]) -> u16| {
        let (pairs, rest) = body.as_chunks::<2>();
        if !rest.is_empty() {
            return Err(ScopeError::NotUtf8);
        }
        let units: Vec<u16> = pairs.iter().map(|&pair| unit(pair)).collect();
        String::from_utf16(&units).map_err(|_| ScopeError::NotUtf8)
    };
    match bytes.as_slice() {
        [0xFF, 0xFE, body @ ..] => utf16(body, u16::from_le_bytes),
        [0xFE, 0xFF, body @ ..] => utf16(body, u16::from_be_bytes),
        _ => String::from_utf8(bytes).map_err(|_| ScopeError::NotUtf8),
    }
}

#[cfg(unix)]
fn has_multiple_hard_links(meta: &fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    meta.nlink() > 1
}

#[cfg(not(unix))]
fn has_multiple_hard_links(_meta: &fs::Metadata) -> bool {
    false
}

struct TempFileGuard {
    path: PathBuf,
    armed: bool,
}

impl TempFileGuard {
    fn new(path: PathBuf) -> Self {
        Self { path, armed: true }
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        if self.armed {
            let _ = fs::remove_file(&self.path);
        }
    }
}

fn create_temp_in_dir(
    parent: &Path,
    restricted_mode: bool,
) -> io::Result<(fs::File, TempFileGuard)> {
    let pid = std::process::id();
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let mut last_err = None;
    for _ in 0..32 {
        let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let tmp_path = parent.join(format!(".dockit-tmp-{pid}-{seq}-{nanos}.tmp"));
        let mut opts = OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        if restricted_mode {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        #[cfg(not(unix))]
        let _ = restricted_mode;
        match opts.open(&tmp_path) {
            Ok(file) => return Ok((file, TempFileGuard::new(tmp_path))),
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {
                last_err = Some(err);
            }
            Err(err) => return Err(err),
        }
    }
    Err(last_err
        .unwrap_or_else(|| io::Error::new(io::ErrorKind::AlreadyExists, "temp file collision")))
}

fn preserve_file_metadata(file: &fs::File, meta: &fs::Metadata) {
    let _ = file.set_permissions(meta.permissions());
    #[cfg(target_os = "macos")]
    {
        use std::os::macos::fs::FileTimesExt;
        if let Ok(created) = meta.created() {
            let _ = file.set_times(fs::FileTimes::new().set_created(created));
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::FileTimesExt;
        if let Ok(created) = meta.created() {
            let _ = file.set_times(fs::FileTimes::new().set_created(created));
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::{fchown, MetadataExt};
        let _ = fchown(file, Some(meta.uid()), Some(meta.gid()));
    }
}

fn should_fallback_in_place(err: &io::Error) -> bool {
    err.kind() == io::ErrorKind::PermissionDenied
}

fn write_in_place_verified(
    canon: &Path,
    before: &fs::Metadata,
    content: &str,
) -> Result<(), ScopeError> {
    if before.file_type().is_symlink() || !before.is_file() {
        return Err(ScopeError::AccessDenied);
    }
    let mut file = OpenOptions::new().write(true).open(canon)?;
    let after = file.metadata()?;
    if !after.is_file() || !same_file_identity(before, &after) || !verify_parent_canonical(canon) {
        return Err(ScopeError::AccessDenied);
    }
    file.write_all(content.as_bytes())?;
    file.set_len(content.len() as u64)?;
    file.sync_all()?;
    Ok(())
}

fn write_atomic_canonical(canon: &Path, content: &str) -> Result<(), ScopeError> {
    let Some(parent) = canon.parent() else {
        return Err(ScopeError::AccessDenied);
    };
    if !verify_parent_canonical(canon) {
        return Err(ScopeError::AccessDenied);
    }
    let existing_meta = match fs::symlink_metadata(canon) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.is_file() {
                return Err(ScopeError::AccessDenied);
            }
            Some(meta)
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => None,
        Err(err) => return Err(ScopeError::Io(err)),
    };

    if let Some(ref before) = existing_meta {
        // Verify write permission on existing file before creating any temp file (blocks overwriting 0444 files).
        let probe = OpenOptions::new().write(true).open(canon)?;
        let probe_meta = probe.metadata()?;
        if !probe_meta.is_file() || !same_file_identity(before, &probe_meta) {
            return Err(ScopeError::AccessDenied);
        }
        drop(probe);

        // Preserve shared hard-link identity by falling back to verified in-place write.
        if has_multiple_hard_links(before) {
            return write_in_place_verified(canon, before, content);
        }
    }

    let (mut tmp_file, mut guard) = match create_temp_in_dir(parent, existing_meta.is_some()) {
        Ok(pair) => pair,
        Err(err) => {
            // Only fall back to in-place write when the parent directory denies temp-file creation
            // (e.g. mode 0555 dir containing a writable file). Never fall back on ENOSPC or other I/O errors.
            if should_fallback_in_place(&err) {
                if let Some(ref before) = existing_meta {
                    return write_in_place_verified(canon, before, content);
                }
            }
            return Err(ScopeError::Io(err));
        }
    };

    if let Some(ref before) = existing_meta {
        preserve_file_metadata(&tmp_file, before);
    }
    tmp_file.write_all(content.as_bytes())?;
    tmp_file.sync_all()?;
    // Close before rename/hard_link (required on Windows).
    drop(tmp_file);

    if !verify_parent_canonical(canon) {
        return Err(ScopeError::AccessDenied);
    }
    match (&existing_meta, fs::symlink_metadata(canon)) {
        (Some(before), Ok(now)) => {
            if now.file_type().is_symlink() || !now.is_file() || !same_file_identity(before, &now) {
                return Err(ScopeError::AccessDenied);
            }
            fs::rename(&guard.path, canon)?;
            guard.disarm();
        }
        (Some(_), Err(err)) => return Err(ScopeError::Io(err)),
        (None, Err(err)) if err.kind() == io::ErrorKind::NotFound => {
            // Prefer hard_link + temp removal so concurrent file creation is never silently overwritten;
            // fall back to rename on filesystems without hard-link support (e.g. exFAT).
            match fs::hard_link(&guard.path, canon) {
                Ok(()) => {
                    // guard removes the temporary link on Drop while canon remains.
                }
                Err(link_err) if link_err.kind() == io::ErrorKind::AlreadyExists => {
                    return Err(ScopeError::Io(link_err));
                }
                Err(_) => {
                    fs::rename(&guard.path, canon)?;
                    guard.disarm();
                }
            }
        }
        _ => return Err(ScopeError::AccessDenied),
    }

    #[cfg(unix)]
    {
        let _ = fs::File::open(parent).and_then(|dir| dir.sync_all());
    }
    Ok(())
}

/// Write UTF-8 text atomically to an already-authorized canonical path without following
/// final-component symlinks. Writes to a sibling temporary file, calls `sync_all`, re-verifies
/// parent and target identity, and atomically replaces (or hard-links for new files).
/// Falls back to verified in-place write for hard-linked files (`nlink > 1`) or writable
/// existing files inside read-only directories.
///
/// # Errors
/// Returns [`ScopeError::AccessDenied`] if verification fails, or [`ScopeError::Io`] on I/O failure.
pub fn write_verified(authorized: &AuthorizedPath, content: &str) -> Result<(), ScopeError> {
    write_atomic_canonical(authorized.as_path(), content)
}

/// Atomically write UTF-8 text to an explicitly user-chosen path (e.g. OS Save HTML dialog),
/// resolving existing file symlinks to their canonical target and rejecting dangling symlinks
/// or directories.
///
/// # Errors
/// Returns [`ScopeError::AccessDenied`] if the path is invalid or a dangling symlink,
/// or [`ScopeError::Io`] on I/O failure.
pub fn write_explicit_atomic(path: &Path, content: &str) -> Result<(), ScopeError> {
    let canon = canonicalize_explicit_file(path).ok_or(ScopeError::AccessDenied)?;
    write_atomic_canonical(&canon, content)
}

impl AuthorizedScope {
    /// Grant `dir` as the workspace, replacing every earlier grant (the previous workspace and
    /// files opened one by one). Refused roots ([`is_refused_root`]) and missing folders grant
    /// nothing and leave the current grants in place.
    pub fn allow_dir(&mut self, dir: &Path) -> Option<PathBuf> {
        let canon = canonicalize_existing(dir)?;
        if !canon.is_dir() || is_refused_root(&canon) {
            return None;
        }
        self.roots = vec![canon.clone()];
        self.files.clear();
        Some(canon)
    }

    /// Grant one file the user picked, in addition to the workspace.
    pub fn allow_file(&mut self, file: &Path) -> Option<PathBuf> {
        let canon = canonicalize_explicit_file(file)?;
        self.files.insert(canon.clone());
        Some(canon)
    }

    /// Authorize either an existing directory or an explicitly selected file path.
    pub fn allow_path(&mut self, path: &Path) -> Option<PathBuf> {
        if path.is_dir() {
            self.allow_dir(path)
        } else {
            self.allow_file(path)
        }
    }

    #[must_use]
    pub fn authorize_dir(&self, dir: &Path) -> Option<AuthorizedPath> {
        let canon = canonicalize_existing(dir)?;
        if !canon.is_dir() {
            return None;
        }
        self.roots
            .iter()
            .any(|r| {
                canon
                    .strip_prefix(r)
                    .is_ok_and(|rel| !has_hidden_component(rel))
            })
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
        self.root_grants_file(&canon)
            .then_some(AuthorizedPath(canon))
    }

    #[must_use]
    pub fn authorize_write(&self, file: &Path) -> Option<AuthorizedPath> {
        let canon = canonicalize_write_target(file)?;
        if self.files.contains(&canon) {
            return Some(AuthorizedPath(canon));
        }
        self.root_grants_file(&canon)
            .then_some(AuthorizedPath(canon))
    }

    /// A file reached through the workspace root: inside it, not hidden, and a document.
    fn root_grants_file(&self, canon: &Path) -> bool {
        has_document_extension(canon)
            && self.roots.iter().any(|root| {
                canon
                    .strip_prefix(root)
                    .is_ok_and(|rel| !has_hidden_component(rel))
            })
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
    use crate::test_util::TempDirGuard;

    fn temp_dir(tag: &str) -> TempDirGuard {
        TempDirGuard::new(tag)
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
        assert!(
            !outside_new.exists(),
            "parent swap before atomic write must not create outside file"
        );
    }

    #[test]
    fn atomic_write_leaves_no_temp_files_and_supports_explicit_saves() {
        let root = temp_dir("atomic-clean");
        let doc = root.join("doc.md");
        let mut scope = AuthorizedScope::default();
        scope.allow_dir(&root);

        scope.write_authorized(&doc, "# V1\n").unwrap();
        scope.write_authorized(&doc, "# V2 updated\n").unwrap();
        assert_eq!(fs::read_to_string(&doc).unwrap(), "# V2 updated\n");

        let html_out = root.join("export.html");
        write_explicit_atomic(&html_out, "<h1>V1</h1>").unwrap();
        write_explicit_atomic(&html_out, "<h1>V2</h1>").unwrap();
        assert_eq!(fs::read_to_string(&html_out).unwrap(), "<h1>V2</h1>");

        let leftovers: Vec<String> = fs::read_dir(&root)
            .unwrap()
            .filter_map(|e| {
                let name = e.ok()?.file_name().to_string_lossy().into_owned();
                name.starts_with(".dockit-tmp-").then_some(name)
            })
            .collect();
        assert_eq!(leftovers, Vec::<String>::new());
    }

    #[cfg(unix)]
    #[test]
    fn atomic_write_preserves_permissions_hard_links_and_readonly_dir_saves() {
        use std::os::unix::fs::{symlink, MetadataExt, PermissionsExt};

        let root = temp_dir("atomic-unix");
        let mut scope = AuthorizedScope::default();
        scope.allow_dir(&root);

        // 1. Existing file mode bits (0640) preserved across atomic rename
        let mode_doc = root.join("mode.md");
        fs::write(&mode_doc, "v1").unwrap();
        fs::set_permissions(&mode_doc, fs::Permissions::from_mode(0o640)).unwrap();
        scope.write_authorized(&mode_doc, "v2").unwrap();
        assert_eq!(fs::metadata(&mode_doc).unwrap().mode() & 0o777, 0o640);
        assert_eq!(fs::read_to_string(&mode_doc).unwrap(), "v2");

        // 2. Hard-linked file preserves link identity (nlink == 2) via in-place fallback
        let hl_a = root.join("hl-a.md");
        let hl_b = root.join("hl-b.md");
        fs::write(&hl_a, "shared-1").unwrap();
        fs::hard_link(&hl_a, &hl_b).unwrap();
        let orig_ino = fs::metadata(&hl_a).unwrap().ino();
        scope.write_authorized(&hl_a, "shared-2").unwrap();
        assert_eq!(fs::metadata(&hl_a).unwrap().nlink(), 2);
        assert_eq!(fs::metadata(&hl_a).unwrap().ino(), orig_ino);
        assert_eq!(fs::read_to_string(&hl_b).unwrap(), "shared-2");

        // 3. Writable file inside a read-only directory (0555) still saves via in-place fallback
        let ro_dir = root.join("ro");
        fs::create_dir_all(&ro_dir).unwrap();
        let ro_file = ro_dir.join("note.md");
        fs::write(&ro_file, "before-ro").unwrap();
        fs::set_permissions(&ro_dir, fs::Permissions::from_mode(0o555)).unwrap();
        let save_res = scope.write_authorized(&ro_file, "after-ro");
        fs::set_permissions(&ro_dir, fs::Permissions::from_mode(0o755)).unwrap();
        save_res.expect("writable file in read-only dir should save via fallback");
        assert_eq!(fs::read_to_string(&ro_file).unwrap(), "after-ro");

        // 4. write_explicit_atomic updates symlinked existing target and rejects dangling symlink
        let real_html = root.join("real.html");
        fs::write(&real_html, "<p>old</p>").unwrap();
        let sym_html = root.join("alias.html");
        symlink(&real_html, &sym_html).unwrap();
        write_explicit_atomic(&sym_html, "<p>new</p>").unwrap();
        assert!(fs::symlink_metadata(&sym_html)
            .unwrap()
            .file_type()
            .is_symlink());
        assert_eq!(fs::read_to_string(&real_html).unwrap(), "<p>new</p>");

        let dangling = root.join("dangling.html");
        symlink(root.join("missing.html"), &dangling).unwrap();
        assert!(matches!(
            write_explicit_atomic(&dangling, "<p>bad</p>"),
            Err(ScopeError::AccessDenied)
        ));
        assert!(!root.join("missing.html").exists());

        // 5. Read-only file (0444) in writable dir must fail with PermissionDenied (skip when root)
        let ro_file_only = root.join("readonly.md");
        fs::write(&ro_file_only, "do-not-overwrite").unwrap();
        fs::set_permissions(&ro_file_only, fs::Permissions::from_mode(0o444)).unwrap();
        let is_root = fs::metadata(&ro_file_only).unwrap().uid() == 0;
        let ro_res = scope.write_authorized(&ro_file_only, "overwritten");
        fs::set_permissions(&ro_file_only, fs::Permissions::from_mode(0o644)).unwrap();
        if !is_root {
            assert!(
                matches!(ro_res, Err(ScopeError::Io(ref e)) if e.kind() == io::ErrorKind::PermissionDenied),
                "0444 file must not be overwritten via rename, got: {ro_res:?}"
            );
            assert_eq!(
                fs::read_to_string(&ro_file_only).unwrap(),
                "do-not-overwrite"
            );
        }
    }

    #[test]
    fn fallback_predicate_only_triggers_on_permission_denied() {
        assert!(should_fallback_in_place(&io::Error::new(
            io::ErrorKind::PermissionDenied,
            "dir not writable"
        )));
        for kind in [
            io::ErrorKind::StorageFull,
            io::ErrorKind::ReadOnlyFilesystem,
            io::ErrorKind::NotFound,
            io::ErrorKind::Other,
        ] {
            assert!(
                !should_fallback_in_place(&io::Error::new(kind, "not permission denied")),
                "must not fall back to in-place write on {kind:?}"
            );
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn atomic_write_preserves_creation_time_on_macos() {
        use std::os::macos::fs::FileTimesExt;
        use std::time::Duration;

        let root = temp_dir("atomic-birthtime");
        let doc = root.join("doc.md");
        fs::write(&doc, "v1").unwrap();
        let past = SystemTime::now() - Duration::from_secs(3600);
        {
            let f = OpenOptions::new().write(true).open(&doc).unwrap();
            f.set_times(fs::FileTimes::new().set_created(past)).unwrap();
        }
        let expected_created = fs::metadata(&doc).unwrap().created().unwrap();

        let mut scope = AuthorizedScope::default();
        scope.allow_dir(&root);
        scope.write_authorized(&doc, "v2 updated").unwrap();

        let actual_created = fs::metadata(&doc).unwrap().created().unwrap();
        assert_eq!(actual_created, expected_created);
        assert_eq!(fs::read_to_string(&doc).unwrap(), "v2 updated");
    }

    #[test]
    fn denies_hidden_subdirectories_in_authorize_dir_while_allowing_explicit_hidden_root() {
        let base = temp_dir("auth-dir-hidden");
        let root = base.join("ws");
        let visible = root.join("docs");
        let hidden = root.join(".private");
        let hidden_sub = hidden.join("notes");
        fs::create_dir_all(&visible).unwrap();
        fs::create_dir_all(&hidden_sub).unwrap();
        fs::write(hidden_sub.join("secret.md"), "TOPSECRET token line").unwrap();

        let mut scope = AuthorizedScope::default();
        assert!(scope.allow_dir(&root).is_some());
        assert!(scope.authorize_dir(&root).is_some());
        assert!(scope.authorize_dir(&visible).is_some());
        assert!(scope.authorize_dir(&hidden).is_none());
        assert!(scope.authorize_dir(&hidden_sub).is_none());

        // An explicitly selected hidden root remains authorized itself, while hidden
        // subdirectories beneath it are still denied.
        let hidden_root = base.join(".explicit-root");
        let hidden_root_visible = hidden_root.join("notes");
        let hidden_root_nested = hidden_root.join(".nested");
        fs::create_dir_all(&hidden_root_visible).unwrap();
        fs::create_dir_all(&hidden_root_nested).unwrap();

        let mut explicit_scope = AuthorizedScope::default();
        assert!(explicit_scope.allow_dir(&hidden_root).is_some());
        assert!(explicit_scope.authorize_dir(&hidden_root).is_some());
        assert!(explicit_scope.authorize_dir(&hidden_root_visible).is_some());
        assert!(explicit_scope.authorize_dir(&hidden_root_nested).is_none());
    }

    #[cfg(unix)]
    #[test]
    fn authorize_read_allows_inside_symlink_and_denies_outside_dotfile_or_dangling() {
        use std::os::unix::fs::symlink;

        let root = temp_dir("read-sym-root");
        let outside = temp_dir("read-sym-out");
        let real = root.join("real.md");
        let dotfile = root.join(".env");
        let secret = outside.join("secret.md");
        fs::write(&real, "# Real").unwrap();
        fs::write(&dotfile, "SECRET=1").unwrap();
        fs::write(&secret, "# Outside").unwrap();

        let link_in = root.join("link-in.md");
        let link_out = root.join("link-out.md");
        let link_dot = root.join("link-dot.md");
        let dangling = root.join("dangling.md");
        symlink(&real, &link_in).unwrap();
        symlink(&secret, &link_out).unwrap();
        symlink(&dotfile, &link_dot).unwrap();
        symlink(root.join("missing.md"), &dangling).unwrap();

        let mut scope = AuthorizedScope::default();
        scope.allow_dir(&root);

        let auth_in = scope
            .authorize_read(&link_in)
            .expect("symlink pointing inside authorized root should be readable");
        assert_eq!(auth_in.as_path(), fs::canonicalize(&real).unwrap());
        assert_eq!(read_verified(&auth_in).unwrap(), "# Real");

        assert!(scope.authorize_read(&link_out).is_none());
        assert!(scope.authorize_read(&link_dot).is_none());
        assert!(scope.authorize_read(&dangling).is_none());
    }

    #[test]
    fn allow_file_and_allow_path_handle_new_files_missing_parents_and_dirs() {
        let root = temp_dir("allow-file-new");
        let mut scope = AuthorizedScope::default();

        // Directory is rejected by allow_file, but accepted by allow_path (via allow_dir)
        assert!(scope.allow_file(&root).is_none());
        let canon_root = fs::canonicalize(&root).unwrap();

        // Non-existent file in an existing parent directory succeeds for write (not read)
        let new_file = root.join("draft.md");
        let canon_new = scope
            .allow_file(&new_file)
            .expect("new file in existing parent should be authorized");
        assert_eq!(canon_new, canon_root.join("draft.md"));
        assert!(scope.is_file_allowed_write(&new_file));
        assert!(!scope.is_file_allowed_read(&new_file));

        // Non-existent file whose parent directory does not exist is rejected
        let missing_parent = root.join("no-such-dir").join("draft.md");
        assert!(scope.allow_file(&missing_parent).is_none());
        assert!(scope.allow_path(&missing_parent).is_none());

        // allow_path dispatches directories to allow_dir and files to allow_file
        let mut path_scope = AuthorizedScope::default();
        assert_eq!(path_scope.allow_path(&root), Some(canon_root.clone()));
        assert!(path_scope.is_dir_allowed(&root));

        let existing = root.join("existing.md");
        fs::write(&existing, "# Existing").unwrap();
        let mut file_scope = AuthorizedScope::default();
        let expected_existing = fs::canonicalize(&existing).unwrap();
        assert_eq!(file_scope.allow_path(&existing), Some(expected_existing));
        assert!(file_scope.is_file_allowed_read(&existing));
        assert!(!file_scope.is_dir_allowed(&root));
    }

    #[cfg(unix)]
    #[test]
    fn is_hidden_name_handles_non_utf8_unix_bytes() {
        use std::os::unix::ffi::OsStrExt;

        assert!(is_hidden_name(OsStr::from_bytes(b".\xff.md")));
        assert!(is_hidden_name(OsStr::from_bytes(b".env")));
        assert!(!is_hidden_name(OsStr::from_bytes(b"a\xff.md")));
        assert!(!is_hidden_name(OsStr::from_bytes(b"")));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn denies_non_utf8_hidden_file_on_linux_filesystem() {
        use std::os::unix::ffi::OsStrExt;

        let root = temp_dir("non-utf8-linux");
        let hidden = root.join(OsStr::from_bytes(b".\xff.md"));
        let visible = root.join(OsStr::from_bytes(b"a\xff.md"));
        fs::write(&hidden, "SECRET").unwrap();
        fs::write(&visible, "# Visible").unwrap();

        let mut scope = AuthorizedScope::default();
        scope.allow_dir(&root);

        assert!(scope.authorize_read(&hidden).is_none());
        assert!(scope.authorize_write(&hidden).is_none());
        assert!(scope.authorize_read(&visible).is_some());
        assert!(scope.authorize_write(&visible).is_some());

        // Readable when asked for, but not listed: a lossy name could not be opened again.
        let payload = crate::workspace::build_folder_payload(&root);
        assert_eq!(payload.files, Vec::new());
    }

    #[test]
    fn refuses_filesystem_volume_and_home_roots_as_workspaces() {
        let mut scope = AuthorizedScope::default();
        let fs_root = std::env::current_dir()
            .unwrap()
            .ancestors()
            .last()
            .unwrap()
            .to_path_buf();
        assert!(is_refused_root(&fs_root));
        assert_eq!(scope.allow_dir(&fs_root), None);
        if let Some(home) = std::env::home_dir().filter(|h| h.is_dir()) {
            assert!(is_refused_root(&home));
            assert_eq!(scope.allow_dir(&home), None);
        }

        // The home folder and every folder above it are refused; folders inside it are not.
        let base = temp_dir("refuse-home");
        let home = base.join("home");
        let project = home.join("project");
        fs::create_dir_all(&project).unwrap();
        let canon = |p: &Path| fs::canonicalize(p).unwrap();
        let fake_home = canon(&home);
        assert!(refused_with_home(&canon(&home), Some(&fake_home)));
        assert!(refused_with_home(&canon(&base), Some(&fake_home)));
        assert!(!refused_with_home(&canon(&project), Some(&fake_home)));
        assert!(!refused_with_home(&canon(&project), None));
        assert!(!is_refused_root(&project));
        assert!(scope.allow_dir(&project).is_some());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_a_mounted_volume_root() {
        use std::os::unix::fs::MetadataExt;

        // Any directory on a different device from its parent is a volume root (/Volumes/X,
        // /mnt/usb, ...). Find one on this machine rather than mounting one.
        let candidates = ["/dev", "/proc", "/sys", "/System/Volumes/Data", "/Volumes"];
        let mount = candidates.iter().map(Path::new).find(|p| {
            let (Ok(m), Some(parent)) = (fs::metadata(p), p.parent()) else {
                return false;
            };
            fs::metadata(parent).is_ok_and(|pm| pm.dev() != m.dev())
        });
        if let Some(mount) = mount {
            assert!(
                is_refused_root(mount),
                "{} is a mount point",
                mount.display()
            );
        }
    }

    #[test]
    fn root_access_is_limited_to_document_extensions() {
        let root = temp_dir("doc-ext");
        let docs = [
            "a.md",
            "B.MARKDOWN",
            "notes.txt",
            "page.html",
            "p.HTM",
            "c.xml",
        ];
        let others = [
            "Makefile",
            "package.json",
            "run.sh",
            "script.js",
            "x.md.bak",
        ];
        for name in docs.iter().chain(&others) {
            fs::write(root.join(name), "x").unwrap();
        }
        let mut scope = AuthorizedScope::default();
        scope.allow_dir(&root);
        for name in docs {
            assert!(scope.is_file_allowed_read(&root.join(name)), "{name}");
            assert!(scope.is_file_allowed_write(&root.join(name)), "{name}");
        }
        assert!(scope.is_file_allowed_write(&root.join("new.md")));
        for name in others {
            assert!(!scope.is_file_allowed_read(&root.join(name)), "{name}");
            assert!(!scope.is_file_allowed_write(&root.join(name)), "{name}");
        }
        assert!(!scope.is_file_allowed_write(&root.join("new.sh")));
        // A file the user picked explicitly stays theirs to open, whatever its extension.
        scope.allow_file(&root.join("Makefile")).unwrap();
        assert!(scope.is_file_allowed_read(&root.join("Makefile")));
    }

    #[test]
    fn opening_a_folder_replaces_earlier_grants() {
        let a = temp_dir("replace-a");
        let b = temp_dir("replace-b");
        let elsewhere = temp_dir("replace-file");
        fs::write(a.join("a.md"), "a").unwrap();
        fs::write(b.join("b.md"), "b").unwrap();
        fs::write(elsewhere.join("x.md"), "x").unwrap();

        let mut scope = AuthorizedScope::default();
        scope.allow_dir(&a).unwrap();
        scope.allow_file(&elsewhere.join("x.md")).unwrap();
        assert!(scope.is_file_allowed_read(&a.join("a.md")));
        assert!(scope.is_file_allowed_read(&elsewhere.join("x.md")));

        scope.allow_dir(&b).unwrap();
        assert!(scope.is_file_allowed_read(&b.join("b.md")));
        assert!(!scope.is_file_allowed_read(&a.join("a.md")));
        assert!(!scope.is_dir_allowed(&a));
        assert!(!scope.is_file_allowed_read(&elsewhere.join("x.md")));

        // A refused or missing folder leaves the current workspace in place.
        assert_eq!(scope.allow_dir(Path::new("/")), None);
        assert_eq!(scope.allow_dir(&b.join("missing")), None);
        assert!(scope.is_file_allowed_read(&b.join("b.md")));
        // Opening a single file keeps the workspace (its sidebar stays usable).
        scope.allow_file(&elsewhere.join("x.md")).unwrap();
        assert!(scope.is_file_allowed_read(&b.join("b.md")));
    }

    #[test]
    fn refused_root_error_says_what_to_do() {
        assert_eq!(
            ScopeError::RefusedRoot.to_string(),
            "Refusing to open a whole drive, volume or home folder: open a folder inside it"
        );
    }

    #[test]
    fn read_verified_decodes_bom_marked_utf16_and_refuses_other_encodings() {
        let root = temp_dir("read-encodings");
        let mut scope = AuthorizedScope::default();
        scope.allow_dir(&root);
        let read = |name: &str, bytes: &[u8]| {
            let path = root.join(name);
            fs::write(&path, bytes).unwrap();
            read_verified(&scope.authorize_read(&path).unwrap())
        };
        let text = "# 見出し\nUTF-16 の本文\n";
        let mut le = vec![0xFF, 0xFE];
        le.extend(text.encode_utf16().flat_map(u16::to_le_bytes));
        let mut be = vec![0xFE, 0xFF];
        be.extend(text.encode_utf16().flat_map(u16::to_be_bytes));
        assert_eq!(read("le.md", &le).unwrap(), text);
        assert_eq!(read("be.md", &be).unwrap(), text);
        // UTF-8, with or without its BOM, reads as before.
        assert_eq!(read("plain.md", text.as_bytes()).unwrap(), text);
        let bom8 = [&[0xEF, 0xBB, 0xBF][..], text.as_bytes()].concat();
        assert_eq!(read("bom8.md", &bom8).unwrap(), format!("\u{feff}{text}"));
        // Shift_JIS for "見出し", and UTF-16 cut in the middle of a unit: refused, never garbled.
        let sjis = [
            b"# ".as_slice(),
            &[0x8C, 0xA9, 0x8F, 0x6F, 0x82, 0xB5],
            b"\n",
        ]
        .concat();
        let err = read("sjis.md", &sjis).unwrap_err();
        assert!(matches!(err, ScopeError::NotUtf8));
        assert_eq!(
            err.to_string(),
            "Cannot read this file: it is not UTF-8 or UTF-16 text (Shift_JIS and other legacy encodings are not converted). Save it as UTF-8 and open it again"
        );
        assert!(matches!(
            read("odd.md", &le[..le.len() - 1]),
            Err(ScopeError::NotUtf8)
        ));
        let lone_surrogate = [0xFF, 0xFE, 0x00, 0xD8, 0x41, 0x00];
        assert!(matches!(
            read("lone.md", &lone_surrogate),
            Err(ScopeError::NotUtf8)
        ));
    }

    #[test]
    fn read_verified_refuses_files_over_the_size_cap() {
        let root = temp_dir("read-cap");
        let doc = root.join("big.md");
        fs::write(&doc, "x".repeat(100)).unwrap();
        let mut scope = AuthorizedScope::default();
        scope.allow_dir(&root);
        let auth = scope.authorize_read(&doc).unwrap();

        assert_eq!(read_verified_within(&auth, 100).unwrap().len(), 100);
        let err = read_verified_within(&auth, 99).unwrap_err();
        assert!(matches!(
            err,
            ScopeError::TooLarge {
                size: 100,
                limit: 99
            }
        ));
        assert_eq!(MAX_TEXT_FILE_BYTES, 8 * 1024 * 1024);
        let shown = ScopeError::TooLarge {
            size: 20 * 1024 * 1024,
            limit: MAX_TEXT_FILE_BYTES,
        }
        .to_string();
        assert_eq!(
            shown,
            "File is too large to open: 20 MB (the limit is 8 MB)"
        );
    }
}

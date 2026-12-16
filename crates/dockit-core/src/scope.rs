use std::collections::HashSet;
use std::ffi::OsStr;
use std::fmt;
use std::fs::{self, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};

use tempfile::{NamedTempFile, TempPath};

use crate::i18n::Language;

pub const MAX_TEXT_FILE_BYTES: u64 = 8 * 1024 * 1024;

#[derive(Default, Debug)]
pub struct AuthorizedScope {
    roots: Vec<PathBuf>,
    files: HashSet<PathBuf>,
}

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

#[derive(Debug)]
pub enum ScopeError {
    AccessDenied,
    RefusedRoot,
    TooLarge { size_bytes: u64, limit_bytes: u64 },
    NotUtf8,
    Io(io::Error),
}

impl ScopeError {
    #[must_use]
    pub fn message(&self, lang: Language) -> String {
        const MB: u64 = 1024 * 1024;
        match self {
            Self::AccessDenied => lang.text("desktop.error.path-outside-workspace"),
            Self::RefusedRoot => lang.text("desktop.error.refused-root"),
            Self::TooLarge {
                size_bytes,
                limit_bytes,
            } => lang.fill(
                "desktop.error.too-large",
                &[
                    ("size", &size_bytes.div_ceil(MB).to_string()),
                    ("limit", &(limit_bytes / MB).to_string()),
                ],
            ),
            Self::NotUtf8 => lang.text("desktop.error.not-utf8"),
            Self::Io(err) => err.to_string(),
        }
    }
}

impl fmt::Display for ScopeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message(Language::default()))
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

const EXTENSIONS_A_WORKSPACE_ROOT_GRANTS_WITHOUT_AN_EXPLICIT_PICK: [&str; 3] =
    ["md", "markdown", "txt"];

fn has_document_extension(p: &Path) -> bool {
    p.extension().and_then(OsStr::to_str).is_some_and(|ext| {
        EXTENSIONS_A_WORKSPACE_ROOT_GRANTS_WITHOUT_AN_EXPLICIT_PICK
            .iter()
            .any(|d| ext.eq_ignore_ascii_case(d))
    })
}

#[must_use]
pub fn is_refused_root(dir: &Path) -> bool {
    let Some(canon) = canonicalize_existing(dir) else {
        return false;
    };
    let home = std::env::home_dir()
        .filter(|h| !h.as_os_str().is_empty())
        .and_then(|h| canonicalize_existing(&h));
    is_too_broad_for_a_workspace(&canon, home.as_deref())
}

fn is_filesystem_or_drive_root(canon: &Path) -> bool {
    canon.parent().is_none()
}

fn is_home_or_contains_home(canon: &Path, home: Option<&Path>) -> bool {
    home.is_some_and(|h| h.starts_with(canon))
}

fn is_mounted_volume_root(canon: &Path) -> bool {
    canon
        .parent()
        .is_some_and(|parent| is_on_another_device_than_its_parent(canon, parent))
}

fn is_too_broad_for_a_workspace(canon: &Path, home: Option<&Path>) -> bool {
    is_filesystem_or_drive_root(canon)
        || is_home_or_contains_home(canon, home)
        || is_mounted_volume_root(canon)
}

#[cfg(unix)]
fn is_on_another_device_than_its_parent(dir: &Path, parent: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    match (fs::metadata(dir), fs::metadata(parent)) {
        (Ok(d), Ok(p)) => d.dev() != p.dev(),
        _ => false,
    }
}

#[cfg(not(unix))]
fn is_on_another_device_than_its_parent(_dir: &Path, _parent: &Path) -> bool {
    false
}

fn has_hidden_component(p: &Path) -> bool {
    p.components().any(|c| match c {
        Component::Normal(name) => is_hidden_name(name),
        _ => false,
    })
}

pub(crate) fn canonicalize_existing(p: &Path) -> Option<PathBuf> {
    dunce::canonicalize(p).ok()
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

fn is_symlink_or_directory(meta: &fs::Metadata) -> bool {
    meta.file_type().is_symlink() || meta.is_dir()
}

fn is_not_found(err: &io::Error) -> bool {
    err.kind() == io::ErrorKind::NotFound
}

fn canonicalize_write_target_refusing_any_symlink_or_directory(p: &Path) -> Option<PathBuf> {
    match fs::symlink_metadata(p) {
        Ok(meta) if is_symlink_or_directory(&meta) => None,
        Ok(_) => canonicalize_existing(p),
        Err(err) if is_not_found(&err) => canonicalize_new_file(p),
        Err(_) => None,
    }
}

fn resolve_symlink_to_an_existing_regular_file(p: &Path) -> Option<PathBuf> {
    let canon = canonicalize_existing(p)?;
    canon.is_file().then_some(canon)
}

fn canonicalize_user_picked_file_resolving_symlinks_to_existing_files(p: &Path) -> Option<PathBuf> {
    match fs::symlink_metadata(p) {
        Ok(meta) if meta.file_type().is_symlink() => resolve_symlink_to_an_existing_regular_file(p),
        Ok(meta) if meta.is_dir() => None,
        Ok(_) => canonicalize_existing(p),
        Err(err) if is_not_found(&err) => canonicalize_new_file(p),
        Err(_) => None,
    }
}

struct CheckedFile {
    meta: fs::Metadata,
    #[cfg(windows)]
    handle: same_file::Handle,
}

#[cfg(unix)]
fn check_without_following_symlinks(p: &Path) -> io::Result<CheckedFile> {
    fs::symlink_metadata(p).map(|meta| CheckedFile { meta })
}

#[cfg(windows)]
fn check_without_following_symlinks(p: &Path) -> io::Result<CheckedFile> {
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Storage::FileSystem::{
        FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_DELETE,
        FILE_SHARE_READ, FILE_SHARE_WRITE,
    };
    let link_or_file_itself = OpenOptions::new()
        .access_mode(0)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS)
        .open(p)?;
    let meta = link_or_file_itself.metadata()?;
    let handle = same_file::Handle::from_file(link_or_file_itself)?;
    Ok(CheckedFile { meta, handle })
}

#[cfg(unix)]
fn same_file_identity(checked: &CheckedFile, opened: &fs::File) -> io::Result<bool> {
    use std::os::unix::fs::MetadataExt;
    let opened = opened.metadata()?;
    Ok(checked.meta.dev() == opened.dev() && checked.meta.ino() == opened.ino())
}

#[cfg(windows)]
fn same_file_identity(checked: &CheckedFile, opened: &fs::File) -> io::Result<bool> {
    Ok(same_file::Handle::from_file(opened.try_clone()?)? == checked.handle)
}

#[cfg(unix)]
fn still_the_checked_file_closing_both_before_the_rename(
    checked: CheckedFile,
    now: CheckedFile,
) -> bool {
    use std::os::unix::fs::MetadataExt;
    checked.meta.dev() == now.meta.dev() && checked.meta.ino() == now.meta.ino()
}

#[cfg(windows)]
fn still_the_checked_file_closing_both_before_the_rename(
    checked: CheckedFile,
    now: CheckedFile,
) -> bool {
    checked.handle == now.handle
}

fn is_same_regular_file(checked: &CheckedFile, opened: &fs::File) -> io::Result<bool> {
    Ok(opened.metadata()?.is_file() && same_file_identity(checked, opened)?)
}

fn parent_unchanged_since_check(canon: &Path) -> bool {
    let Some(parent) = canon.parent() else {
        return false;
    };
    canonicalize_existing(parent).as_deref() == Some(parent)
}

fn ensure_parent_unchanged_since_check(canon: &Path) -> Result<(), ScopeError> {
    if !parent_unchanged_since_check(canon) {
        return Err(ScopeError::AccessDenied);
    }
    Ok(())
}

fn reject_symlinked_or_non_regular_final_component(meta: &fs::Metadata) -> Result<(), ScopeError> {
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err(ScopeError::AccessDenied);
    }
    Ok(())
}

fn ensure_opened_file_is_the_checked_one_in_an_unchanged_parent(
    canon: &Path,
    checked: &CheckedFile,
    opened: &fs::File,
) -> Result<fs::Metadata, ScopeError> {
    if !is_same_regular_file(checked, opened)? {
        return Err(ScopeError::AccessDenied);
    }
    ensure_parent_unchanged_since_check(canon)?;
    Ok(opened.metadata()?)
}

pub fn read_verified(authorized: &AuthorizedPath) -> Result<String, ScopeError> {
    decode_text(read_verified_bytes_within(
        authorized.as_path(),
        MAX_TEXT_FILE_BYTES,
    )?)
}

fn ensure_within_size_limit(size_bytes: u64, limit_bytes: u64) -> Result<(), ScopeError> {
    if size_bytes > limit_bytes {
        return Err(ScopeError::TooLarge {
            size_bytes,
            limit_bytes,
        });
    }
    Ok(())
}

fn read_never_past_the_limit_even_if_the_file_grew(
    file: fs::File,
    limit_bytes: u64,
) -> Result<Vec<u8>, ScopeError> {
    let mut bytes = Vec::new();
    file.take(limit_bytes.saturating_add(1))
        .read_to_end(&mut bytes)?;
    ensure_within_size_limit(bytes.len() as u64, limit_bytes)?;
    Ok(bytes)
}

pub(crate) fn read_verified_bytes_within(
    canon: &Path,
    limit_bytes: u64,
) -> Result<Vec<u8>, ScopeError> {
    let checked = check_without_following_symlinks(canon)?;
    reject_symlinked_or_non_regular_final_component(&checked.meta)?;
    let file = fs::File::open(canon)?;
    let opened =
        ensure_opened_file_is_the_checked_one_in_an_unchanged_parent(canon, &checked, &file)?;
    ensure_within_size_limit(opened.len(), limit_bytes)?;
    read_never_past_the_limit_even_if_the_file_grew(file, limit_bytes)
}

pub fn decode_text(bytes: Vec<u8>) -> Result<String, ScopeError> {
    let decode_utf16_after_its_byte_order_mark = |body: &[u8], unit: fn([u8; 2]) -> u16| {
        let (pairs, rest) = body.as_chunks::<2>();
        if !rest.is_empty() {
            return Err(ScopeError::NotUtf8);
        }
        let units: Vec<u16> = pairs.iter().map(|&pair| unit(pair)).collect();
        String::from_utf16(&units).map_err(|_| ScopeError::NotUtf8)
    };
    match bytes.as_slice() {
        [0xFF, 0xFE, body @ ..] => decode_utf16_after_its_byte_order_mark(body, u16::from_le_bytes),
        [0xFE, 0xFF, body @ ..] => decode_utf16_after_its_byte_order_mark(body, u16::from_be_bytes),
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

fn create_temp_in_dir(parent: &Path, for_a_new_file: bool) -> io::Result<NamedTempFile> {
    let mut temp = tempfile::Builder::new();
    temp.prefix(".dockit-tmp-").suffix(".tmp");
    #[cfg(unix)]
    if for_a_new_file {
        use std::os::unix::fs::PermissionsExt;
        temp.permissions(fs::Permissions::from_mode(0o666));
    }
    #[cfg(not(unix))]
    let _ = for_a_new_file;
    temp.tempfile_in(parent)
}

#[cfg(target_os = "macos")]
fn preserve_creation_time(file: &fs::File, meta: &fs::Metadata) {
    use std::os::macos::fs::FileTimesExt;
    let Ok(created) = meta.created() else {
        return;
    };
    let _ = file.set_times(fs::FileTimes::new().set_created(created));
}

#[cfg(windows)]
fn preserve_creation_time(file: &fs::File, meta: &fs::Metadata) {
    use std::os::windows::fs::FileTimesExt;
    let Ok(created) = meta.created() else {
        return;
    };
    let _ = file.set_times(fs::FileTimes::new().set_created(created));
}

#[cfg(not(any(target_os = "macos", windows)))]
fn preserve_creation_time(_file: &fs::File, _meta: &fs::Metadata) {}

#[cfg(unix)]
fn preserve_owner(file: &fs::File, meta: &fs::Metadata) {
    use std::os::unix::fs::{fchown, MetadataExt};
    let _ = fchown(file, Some(meta.uid()), Some(meta.gid()));
}

#[cfg(not(unix))]
fn preserve_owner(_file: &fs::File, _meta: &fs::Metadata) {}

fn preserve_file_metadata(file: &fs::File, meta: &fs::Metadata) {
    let _ = file.set_permissions(meta.permissions());
    preserve_creation_time(file, meta);
    preserve_owner(file, meta);
}

fn may_fall_back_to_in_place_write(temp_creation_error: &io::Error) -> bool {
    temp_creation_error.kind() == io::ErrorKind::PermissionDenied
}

fn write_in_place_verified(
    canon: &Path,
    checked: &CheckedFile,
    content: &str,
) -> Result<(), ScopeError> {
    reject_symlinked_or_non_regular_final_component(&checked.meta)?;
    let mut file = OpenOptions::new().write(true).open(canon)?;
    ensure_opened_file_is_the_checked_one_in_an_unchanged_parent(canon, checked, &file)?;
    file.write_all(content.as_bytes())?;
    file.set_len(content.len() as u64)?;
    file.sync_all()?;
    Ok(())
}

fn existing_regular_file_refusing_symlinks(
    canon: &Path,
) -> Result<Option<CheckedFile>, ScopeError> {
    match check_without_following_symlinks(canon) {
        Ok(checked) => {
            reject_symlinked_or_non_regular_final_component(&checked.meta).map(|()| Some(checked))
        }
        Err(err) if is_not_found(&err) => Ok(None),
        Err(err) => Err(ScopeError::Io(err)),
    }
}

fn ensure_existing_file_is_writable_before_creating_any_temp_file(
    canon: &Path,
    checked: &CheckedFile,
) -> Result<(), ScopeError> {
    let probe = OpenOptions::new().write(true).open(canon)?;
    if !is_same_regular_file(checked, &probe)? {
        return Err(ScopeError::AccessDenied);
    }
    Ok(())
}

fn write_in_place_when_the_directory_refuses_temp_files(
    canon: &Path,
    existing: Option<&CheckedFile>,
    content: &str,
    temp_creation_error: io::Error,
) -> Result<(), ScopeError> {
    match existing {
        Some(checked) if may_fall_back_to_in_place_write(&temp_creation_error) => {
            write_in_place_verified(canon, checked, content)
        }
        _ => Err(ScopeError::Io(temp_creation_error)),
    }
}

fn close_before_the_rename_as_windows_requires(temp: NamedTempFile) -> TempPath {
    temp.into_temp_path()
}

fn replace_the_checked_file_if_unchanged(
    canon: &Path,
    checked: CheckedFile,
    temp: TempPath,
) -> Result<(), ScopeError> {
    let now = check_without_following_symlinks(canon)?;
    reject_symlinked_or_non_regular_final_component(&now.meta)?;
    if !still_the_checked_file_closing_both_before_the_rename(checked, now) {
        return Err(ScopeError::AccessDenied);
    }
    temp.persist(canon).map_err(|e| ScopeError::Io(e.error))
}

fn ensure_still_absent(canon: &Path) -> Result<(), ScopeError> {
    match fs::symlink_metadata(canon) {
        Err(err) if is_not_found(&err) => Ok(()),
        _ => Err(ScopeError::AccessDenied),
    }
}

fn rename_where_the_filesystem_cannot_refuse_to_overwrite(
    canon: &Path,
    temp: TempPath,
) -> Result<(), ScopeError> {
    ensure_still_absent(canon)?;
    temp.persist(canon).map_err(|e| ScopeError::Io(e.error))
}

fn create_the_new_file_without_overwriting_one_created_meanwhile(
    canon: &Path,
    temp: TempPath,
) -> Result<(), ScopeError> {
    ensure_still_absent(canon)?;
    match temp.persist_noclobber(canon) {
        Ok(()) => Ok(()),
        Err(e) if e.error.kind() == io::ErrorKind::AlreadyExists => Err(ScopeError::Io(e.error)),
        Err(e) => rename_where_the_filesystem_cannot_refuse_to_overwrite(canon, e.path),
    }
}

#[cfg(unix)]
fn sync_the_directory_entry(parent: &Path) {
    let _ = fs::File::open(parent).and_then(|dir| dir.sync_all());
}

#[cfg(not(unix))]
fn sync_the_directory_entry(_parent: &Path) {}

fn write_atomic_canonical(canon: &Path, content: &str) -> Result<(), ScopeError> {
    let parent = canon.parent().ok_or(ScopeError::AccessDenied)?;
    ensure_parent_unchanged_since_check(canon)?;
    let existing = existing_regular_file_refusing_symlinks(canon)?;
    if let Some(checked) = &existing {
        ensure_existing_file_is_writable_before_creating_any_temp_file(canon, checked)?;
    }
    if let Some(checked) = existing
        .as_ref()
        .filter(|c| has_multiple_hard_links(&c.meta))
    {
        return write_in_place_verified(canon, checked, content);
    }

    let mut temp = match create_temp_in_dir(parent, existing.is_none()) {
        Ok(temp) => temp,
        Err(err) => {
            return write_in_place_when_the_directory_refuses_temp_files(
                canon,
                existing.as_ref(),
                content,
                err,
            )
        }
    };
    if let Some(checked) = &existing {
        preserve_file_metadata(temp.as_file(), &checked.meta);
    }
    temp.write_all(content.as_bytes())?;
    temp.as_file().sync_all()?;
    let temp = close_before_the_rename_as_windows_requires(temp);

    ensure_parent_unchanged_since_check(canon)?;
    match existing {
        Some(checked) => replace_the_checked_file_if_unchanged(canon, checked, temp)?,
        None => create_the_new_file_without_overwriting_one_created_meanwhile(canon, temp)?,
    }
    sync_the_directory_entry(parent);
    Ok(())
}

pub fn write_verified(authorized: &AuthorizedPath, content: &str) -> Result<(), ScopeError> {
    write_atomic_canonical(authorized.as_path(), content)
}

pub fn write_explicit_atomic(path: &Path, content: &str) -> Result<(), ScopeError> {
    let canon = canonicalize_user_picked_file_resolving_symlinks_to_existing_files(path)
        .ok_or(ScopeError::AccessDenied)?;
    write_atomic_canonical(&canon, content)
}

fn is_inside_root_through_no_hidden_component(canon: &Path, root: &Path) -> bool {
    canon
        .strip_prefix(root)
        .is_ok_and(|rel| !has_hidden_component(rel))
}

impl AuthorizedScope {
    fn replace_every_grant_with_the_workspace(&mut self, canon: PathBuf) {
        self.roots = vec![canon];
        self.files.clear();
    }

    pub fn allow_dir(&mut self, dir: &Path) -> Option<PathBuf> {
        let canon = canonicalize_existing(dir)?;
        if !canon.is_dir() || is_refused_root(&canon) {
            return None;
        }
        self.replace_every_grant_with_the_workspace(canon.clone());
        Some(canon)
    }

    pub fn allow_file(&mut self, file: &Path) -> Option<PathBuf> {
        let canon = canonicalize_user_picked_file_resolving_symlinks_to_existing_files(file)?;
        self.files.insert(canon.clone());
        Some(canon)
    }

    pub fn allow_path(&mut self, path: &Path) -> Option<PathBuf> {
        if path.is_dir() {
            return self.allow_dir(path);
        }
        self.allow_file(path)
    }

    #[must_use]
    pub fn authorize_dir(&self, dir: &Path) -> Option<AuthorizedPath> {
        let canon = canonicalize_existing(dir)?;
        if !canon.is_dir() {
            return None;
        }
        self.roots
            .iter()
            .any(|root| is_inside_root_through_no_hidden_component(&canon, root))
            .then_some(AuthorizedPath(canon))
    }

    #[must_use]
    pub fn authorize_read(&self, file: &Path) -> Option<AuthorizedPath> {
        let canon = canonicalize_existing(file)?;
        if !canon.is_file() {
            return None;
        }
        self.authorize_picked_or_root_granted(canon)
    }

    #[must_use]
    pub fn authorize_write(&self, file: &Path) -> Option<AuthorizedPath> {
        let canon = canonicalize_write_target_refusing_any_symlink_or_directory(file)?;
        self.authorize_picked_or_root_granted(canon)
    }

    fn authorize_picked_or_root_granted(&self, canon: PathBuf) -> Option<AuthorizedPath> {
        let granted = self.files.contains(&canon) || self.root_grants_document(&canon);
        granted.then_some(AuthorizedPath(canon))
    }

    fn root_grants_document(&self, canon: &Path) -> bool {
        has_document_extension(canon)
            && self
                .roots
                .iter()
                .any(|root| is_inside_root_through_no_hidden_component(canon, root))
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

    pub fn read_authorized_to_string(&self, path: &Path) -> Result<String, ScopeError> {
        let auth = self.authorize_read(path).ok_or(ScopeError::AccessDenied)?;
        read_verified(&auth)
    }

    pub fn write_authorized(&self, path: &Path, content: &str) -> Result<(), ScopeError> {
        let auth = self.authorize_write(path).ok_or(ScopeError::AccessDenied)?;
        write_verified(&auth, content)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::temp_dir;
    use tempfile::TempDir;

    fn scope_over(root: &Path) -> AuthorizedScope {
        let mut scope = AuthorizedScope::default();
        scope.allow_dir(root);
        scope
    }

    struct WorkspaceWithSecrets {
        root: TempDir,
        outside: TempDir,
        doc: PathBuf,
        env_file: PathBuf,
        git_cfg: PathBuf,
        secret: PathBuf,
        scope: AuthorizedScope,
    }

    fn workspace_with_secrets() -> WorkspaceWithSecrets {
        let root = temp_dir("allowed");
        let outside = temp_dir("outside");
        let doc = root.path().join("guide.md");
        let env_file = root.path().join(".env");
        let git_dir = root.path().join(".git");
        fs::create_dir_all(&git_dir).unwrap();
        let git_cfg = git_dir.join("config");
        let secret = outside.path().join("secret.md");
        fs::write(&doc, "# Guide").unwrap();
        fs::write(&env_file, "TOKEN=secret").unwrap();
        fs::write(&git_cfg, "[core]").unwrap();
        fs::write(&secret, "confidential").unwrap();
        let scope = scope_over(root.path());
        WorkspaceWithSecrets {
            root,
            outside,
            doc,
            env_file,
            git_cfg,
            secret,
            scope,
        }
    }

    #[test]
    fn grants_documents_inside_the_workspace_root_for_verified_reads_and_writes() {
        let ws = workspace_with_secrets();
        assert!(ws.scope.is_dir_allowed(ws.root.path()));
        assert!(ws.scope.is_file_allowed_read(&ws.doc));
        assert!(ws.scope.is_file_allowed_write(&ws.doc));
        assert!(ws
            .scope
            .is_file_allowed_write(&ws.root.path().join("new.md")));
        assert_eq!(
            ws.scope.read_authorized_to_string(&ws.doc).unwrap(),
            "# Guide"
        );
        ws.scope.write_authorized(&ws.doc, "# Updated").unwrap();
        assert_eq!(fs::read_to_string(&ws.doc).unwrap(), "# Updated");
        let created = ws.root.path().join("created.md");
        ws.scope.write_authorized(&created, "# New").unwrap();
        assert_eq!(fs::read_to_string(&created).unwrap(), "# New");
    }

    #[test]
    fn denies_paths_outside_the_root_traversal_and_hidden_dotfiles() {
        let ws = workspace_with_secrets();
        assert!(!ws.scope.is_file_allowed_read(&ws.secret));
        assert!(!ws.scope.is_file_allowed_write(&ws.secret));
        assert!(matches!(
            ws.scope.write_authorized(&ws.secret, "pwned"),
            Err(ScopeError::AccessDenied)
        ));
        assert!(!ws
            .scope
            .is_file_allowed_read(&ws.root.path().join("../outside/secret.md")));
        assert!(!ws.scope.is_file_allowed_read(&ws.env_file));
        assert!(!ws.scope.is_file_allowed_write(&ws.env_file));
        assert!(!ws.scope.is_file_allowed_read(&ws.git_cfg));
        assert!(!ws.scope.is_dir_allowed(ws.outside.path()));
    }

    #[test]
    fn an_explicitly_picked_file_outside_the_root_becomes_readable_and_writable() {
        let mut ws = workspace_with_secrets();
        let canon_secret = ws
            .scope
            .allow_file(&ws.secret)
            .expect("allow explicit file");
        assert!(ws.scope.is_file_allowed_read(&canon_secret));
        assert!(ws.scope.is_file_allowed_write(&canon_secret));
        ws.scope
            .write_authorized(&canon_secret, "updated secret")
            .unwrap();
        assert_eq!(fs::read_to_string(&ws.secret).unwrap(), "updated secret");
    }

    #[cfg(unix)]
    struct SymlinksOutOfAndIntoTheRoot {
        _root: TempDir,
        _outside: TempDir,
        inside_real: PathBuf,
        outside_existing: PathBuf,
        outside_new: PathBuf,
        root_dotfile: PathBuf,
        dangling_outside: PathBuf,
        dangling_dotfile: PathBuf,
        link_outside: PathBuf,
        link_inside: PathBuf,
        scope: AuthorizedScope,
    }

    #[cfg(unix)]
    fn symlinks_out_of_and_into_the_root() -> SymlinksOutOfAndIntoTheRoot {
        use std::os::unix::fs::symlink;

        let root = temp_dir("sym-root");
        let outside = temp_dir("sym-outside");
        let inside_real = root.path().join("real.md");
        fs::write(&inside_real, "# Real").unwrap();
        let outside_existing = outside.path().join("existing.md");
        fs::write(&outside_existing, "# Outside").unwrap();
        let outside_new = outside.path().join("pwned.md");
        let dangling_outside = root.path().join("dangling-out.md");
        symlink(&outside_new, &dangling_outside).unwrap();
        let root_dotfile = root.path().join(".env");
        let dangling_dotfile = root.path().join("dangling-dot.md");
        symlink(&root_dotfile, &dangling_dotfile).unwrap();
        let link_outside = root.path().join("link-out.md");
        symlink(&outside_existing, &link_outside).unwrap();
        let link_inside = root.path().join("link-in.md");
        symlink(&inside_real, &link_inside).unwrap();
        let scope = scope_over(root.path());
        SymlinksOutOfAndIntoTheRoot {
            _root: root,
            _outside: outside,
            inside_real,
            outside_existing,
            outside_new,
            root_dotfile,
            dangling_outside,
            dangling_dotfile,
            link_outside,
            link_inside,
            scope,
        }
    }

    #[cfg(unix)]
    #[test]
    fn denies_writes_through_dangling_and_existing_symlinks() {
        let links = symlinks_out_of_and_into_the_root();
        for bad in [
            &links.dangling_outside,
            &links.dangling_dotfile,
            &links.link_outside,
            &links.link_inside,
        ] {
            assert!(
                !links.scope.is_file_allowed_write(bad),
                "write should be denied for symlink {}",
                bad.display()
            );
            assert!(
                matches!(
                    links.scope.write_authorized(bad, "overwritten"),
                    Err(ScopeError::AccessDenied)
                ),
                "write_authorized should reject symlink {}",
                bad.display()
            );
        }
        assert!(
            !links.outside_new.exists(),
            "dangling symlink must not create outside file"
        );
        assert!(
            !links.root_dotfile.exists(),
            "dangling symlink must not create dotfile"
        );
        assert_eq!(
            fs::read_to_string(&links.outside_existing).unwrap(),
            "# Outside"
        );
        assert_eq!(fs::read_to_string(&links.inside_real).unwrap(), "# Real");
    }

    #[cfg(unix)]
    #[test]
    fn allow_file_refuses_a_dangling_symlink() {
        let mut links = symlinks_out_of_and_into_the_root();
        assert!(links.scope.allow_file(&links.dangling_outside).is_none());
    }

    #[cfg(unix)]
    #[test]
    fn allow_file_on_a_symlink_to_an_existing_file_grants_its_canonical_target() {
        let mut links = symlinks_out_of_and_into_the_root();
        let canon = links
            .scope
            .allow_file(&links.link_outside)
            .expect("explicit symlink to existing file should authorize target");
        assert_eq!(canon, dunce::canonicalize(&links.outside_existing).unwrap());
        assert_eq!(
            links.scope.read_authorized_to_string(&canon).unwrap(),
            "# Outside"
        );
        links
            .scope
            .write_authorized(&canon, "# Saved via canonical")
            .unwrap();
        assert_eq!(
            fs::read_to_string(&links.outside_existing).unwrap(),
            "# Saved via canonical"
        );
    }

    #[cfg(unix)]
    fn swap_the_directory_for_a_symlink_pointing_outside(
        dir: &Path,
        moved_to: &Path,
        outside: &Path,
    ) {
        fs::rename(dir, moved_to).unwrap();
        std::os::unix::fs::symlink(outside, dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn denies_io_when_parent_directory_is_swapped_to_symlink_after_authorization() {
        let root_dir = temp_dir("swap-root");
        let root = root_dir.path();
        let outside_dir = temp_dir("swap-outside");
        let outside = outside_dir.path();
        let sub = root.join("sub");
        fs::create_dir_all(&sub).unwrap();
        let existing_in = sub.join("existing.md");
        fs::write(&existing_in, "# Inside").unwrap();
        let existing_out = outside.join("existing.md");
        fs::write(&existing_out, "# Outside secret").unwrap();

        let scope = scope_over(root);
        let auth_read = scope.authorize_read(&existing_in).unwrap();
        let auth_write_existing = scope.authorize_write(&existing_in).unwrap();
        let auth_write_new = scope.authorize_write(&sub.join("brand-new.md")).unwrap();

        swap_the_directory_for_a_symlink_pointing_outside(&sub, &root.join("sub_moved"), outside);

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
    fn the_identity_checks_tell_two_files_apart_on_every_platform() {
        let root_dir = temp_dir("identity");
        let root = root_dir.path();
        let checked_doc = root.join("checked.md");
        let other_doc = root.join("other.md");
        fs::write(&checked_doc, "checked").unwrap();
        fs::write(&other_doc, "other").unwrap();
        let check = |p: &Path| check_without_following_symlinks(p).unwrap();
        let open = |p: &Path| fs::File::open(p).unwrap();

        assert!(is_same_regular_file(&check(&checked_doc), &open(&checked_doc)).unwrap());
        assert!(!is_same_regular_file(&check(&checked_doc), &open(&other_doc)).unwrap());
        assert!(still_the_checked_file_closing_both_before_the_rename(
            check(&checked_doc),
            check(&checked_doc)
        ));
        assert!(!still_the_checked_file_closing_both_before_the_rename(
            check(&checked_doc),
            check(&other_doc)
        ));
        assert!(matches!(
            write_in_place_verified(&other_doc, &check(&checked_doc), "pwned"),
            Err(ScopeError::AccessDenied)
        ));
        assert_eq!(fs::read_to_string(&other_doc).unwrap(), "other");
    }

    #[test]
    fn canonical_paths_carry_no_windows_verbatim_prefix_into_studio() {
        let dir = temp_dir("canon-plain");
        let canon = canonicalize_existing(dir.path()).unwrap();
        assert!(
            !canon.to_string_lossy().starts_with(r"\\?\"),
            "{}",
            canon.display()
        );
        assert!(canon.is_absolute());
    }

    #[test]
    fn atomic_write_leaves_no_temp_files_and_supports_explicit_saves() {
        let root_dir = temp_dir("atomic-clean");
        let root = root_dir.path();
        let doc = root.join("doc.md");
        let scope = scope_over(root);

        scope.write_authorized(&doc, "# V1\n").unwrap();
        scope.write_authorized(&doc, "# V2 updated\n").unwrap();
        assert_eq!(fs::read_to_string(&doc).unwrap(), "# V2 updated\n");

        let html_out = root.join("export.html");
        write_explicit_atomic(&html_out, "<h1>V1</h1>").unwrap();
        write_explicit_atomic(&html_out, "<h1>V2</h1>").unwrap();
        assert_eq!(fs::read_to_string(&html_out).unwrap(), "<h1>V2</h1>");

        let leftovers: Vec<String> = fs::read_dir(root)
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
    fn atomic_write_preserves_the_mode_bits_of_an_existing_file() {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};

        let root_dir = temp_dir("atomic-mode");
        let root = root_dir.path();
        let scope = scope_over(root);
        let mode_doc = root.join("mode.md");
        fs::write(&mode_doc, "v1").unwrap();
        fs::set_permissions(&mode_doc, fs::Permissions::from_mode(0o640)).unwrap();
        scope.write_authorized(&mode_doc, "v2").unwrap();
        assert_eq!(fs::metadata(&mode_doc).unwrap().mode() & 0o777, 0o640);
        assert_eq!(fs::read_to_string(&mode_doc).unwrap(), "v2");
    }

    #[cfg(unix)]
    #[test]
    fn atomic_write_keeps_a_hard_linked_file_shared_by_writing_it_in_place() {
        use std::os::unix::fs::MetadataExt;

        let root_dir = temp_dir("atomic-hard-link");
        let root = root_dir.path();
        let scope = scope_over(root);
        let hl_a = root.join("hl-a.md");
        let hl_b = root.join("hl-b.md");
        fs::write(&hl_a, "shared-1").unwrap();
        fs::hard_link(&hl_a, &hl_b).unwrap();
        let orig_ino = fs::metadata(&hl_a).unwrap().ino();
        scope.write_authorized(&hl_a, "shared-2").unwrap();
        assert_eq!(fs::metadata(&hl_a).unwrap().nlink(), 2);
        assert_eq!(fs::metadata(&hl_a).unwrap().ino(), orig_ino);
        assert_eq!(fs::read_to_string(&hl_b).unwrap(), "shared-2");
    }

    #[cfg(unix)]
    #[test]
    fn a_writable_file_in_a_read_only_directory_still_saves_in_place() {
        use std::os::unix::fs::PermissionsExt;

        let root_dir = temp_dir("atomic-ro-dir");
        let root = root_dir.path();
        let scope = scope_over(root);
        let ro_dir = root.join("ro");
        fs::create_dir_all(&ro_dir).unwrap();
        let ro_file = ro_dir.join("note.md");
        fs::write(&ro_file, "before-ro").unwrap();
        fs::set_permissions(&ro_dir, fs::Permissions::from_mode(0o555)).unwrap();
        let save_res = scope.write_authorized(&ro_file, "after-ro");
        fs::set_permissions(&ro_dir, fs::Permissions::from_mode(0o755)).unwrap();
        save_res.expect("writable file in read-only dir should save via fallback");
        assert_eq!(fs::read_to_string(&ro_file).unwrap(), "after-ro");
    }

    #[cfg(unix)]
    #[test]
    fn explicit_save_writes_through_a_symlink_to_an_existing_file_and_refuses_a_dangling_one() {
        use std::os::unix::fs::symlink;

        let root_dir = temp_dir("atomic-explicit-symlink");
        let root = root_dir.path();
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
    }

    #[cfg(unix)]
    #[test]
    fn a_read_only_file_in_a_writable_directory_is_not_replaced_by_rename() {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};

        let root_dir = temp_dir("atomic-ro-file");
        let root = root_dir.path();
        let scope = scope_over(root);
        let ro_file_only = root.join("readonly.md");
        fs::write(&ro_file_only, "do-not-overwrite").unwrap();
        fs::set_permissions(&ro_file_only, fs::Permissions::from_mode(0o444)).unwrap();
        let running_as_root_bypasses_file_modes = fs::metadata(&ro_file_only).unwrap().uid() == 0;
        let ro_res = scope.write_authorized(&ro_file_only, "overwritten");
        fs::set_permissions(&ro_file_only, fs::Permissions::from_mode(0o644)).unwrap();
        if running_as_root_bypasses_file_modes {
            return;
        }
        assert!(
            matches!(ro_res, Err(ScopeError::Io(ref e)) if e.kind() == io::ErrorKind::PermissionDenied),
            "0444 file must not be overwritten via rename, got: {ro_res:?}"
        );
        assert_eq!(
            fs::read_to_string(&ro_file_only).unwrap(),
            "do-not-overwrite"
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_new_file_gets_the_mode_any_new_file_gets_not_the_private_temp_mode() {
        use std::os::unix::fs::PermissionsExt;

        let root_dir = temp_dir("atomic-new-mode");
        let root = root_dir.path();
        let reference = root.join("reference.md");
        fs::write(&reference, "made by fs::write").unwrap();
        let saved = root.join("saved.md");
        scope_over(root)
            .write_authorized(&saved, "made by a save")
            .unwrap();
        let mode = |p: &Path| fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&saved), mode(&reference));
        assert_eq!(fs::read_to_string(&saved).unwrap(), "made by a save");
    }

    #[test]
    fn a_new_file_never_overwrites_one_created_after_the_check() {
        let root_dir = temp_dir("atomic-noclobber");
        let root = root_dir.path();
        let doc = root.join("doc.md");
        let temp = create_temp_in_dir(root, true).unwrap().into_temp_path();
        let temp_name = temp.to_path_buf();
        fs::write(&doc, "created meanwhile").unwrap();
        assert!(matches!(
            create_the_new_file_without_overwriting_one_created_meanwhile(&doc, temp),
            Err(ScopeError::AccessDenied)
        ));
        assert_eq!(fs::read_to_string(&doc).unwrap(), "created meanwhile");
        assert!(!temp_name.exists(), "the temp file is removed");
    }

    #[test]
    fn a_new_file_falls_back_to_a_checked_rename_only_where_no_clobber_is_unsupported() {
        let root_dir = temp_dir("atomic-noclobber-fallback");
        let root = root_dir.path();
        let doc = root.join("doc.md");
        let temp = create_temp_in_dir(root, true).unwrap().into_temp_path();
        rename_where_the_filesystem_cannot_refuse_to_overwrite(&doc, temp).unwrap();
        assert!(doc.is_file());

        let late = create_temp_in_dir(root, true).unwrap().into_temp_path();
        let late_name = late.to_path_buf();
        fs::write(&doc, "kept").unwrap();
        assert!(matches!(
            rename_where_the_filesystem_cannot_refuse_to_overwrite(&doc, late),
            Err(ScopeError::AccessDenied)
        ));
        assert_eq!(fs::read_to_string(&doc).unwrap(), "kept");
        assert!(!late_name.exists());
    }

    #[test]
    fn fallback_predicate_only_triggers_on_permission_denied() {
        assert!(may_fall_back_to_in_place_write(&io::Error::new(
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
                !may_fall_back_to_in_place_write(&io::Error::new(kind, "not permission denied")),
                "must not fall back to in-place write on {kind:?}"
            );
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn atomic_write_preserves_creation_time_on_macos() {
        use std::os::macos::fs::FileTimesExt;
        use std::time::{Duration, SystemTime};

        let root_dir = temp_dir("atomic-birthtime");
        let root = root_dir.path();
        let doc = root.join("doc.md");
        fs::write(&doc, "v1").unwrap();
        let past = SystemTime::now() - Duration::from_secs(3600);
        {
            let f = OpenOptions::new().write(true).open(&doc).unwrap();
            f.set_times(fs::FileTimes::new().set_created(past)).unwrap();
        }
        let expected_created = fs::metadata(&doc).unwrap().created().unwrap();

        let scope = scope_over(root);
        scope.write_authorized(&doc, "v2 updated").unwrap();

        let actual_created = fs::metadata(&doc).unwrap().created().unwrap();
        assert_eq!(actual_created, expected_created);
        assert_eq!(fs::read_to_string(&doc).unwrap(), "v2 updated");
    }

    #[test]
    fn authorize_dir_denies_hidden_subdirectories_of_the_root() {
        let base_dir = temp_dir("auth-dir-hidden");
        let base = base_dir.path();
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
    }

    #[test]
    fn an_explicitly_opened_hidden_root_is_authorized_but_hidden_folders_beneath_it_are_not() {
        let base_dir = temp_dir("auth-dir-hidden-root");
        let base = base_dir.path();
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

        let root_dir = temp_dir("read-sym-root");
        let root = root_dir.path();
        let outside_dir = temp_dir("read-sym-out");
        let outside = outside_dir.path();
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

        let scope = scope_over(root);

        let auth_in = scope
            .authorize_read(&link_in)
            .expect("symlink pointing inside authorized root should be readable");
        assert_eq!(auth_in.as_path(), dunce::canonicalize(&real).unwrap());
        assert_eq!(read_verified(&auth_in).unwrap(), "# Real");

        assert!(scope.authorize_read(&link_out).is_none());
        assert!(scope.authorize_read(&link_dot).is_none());
        assert!(scope.authorize_read(&dangling).is_none());
    }

    #[test]
    fn allow_file_rejects_a_directory() {
        let root_dir = temp_dir("allow-file-dir");
        let root = root_dir.path();
        let mut scope = AuthorizedScope::default();
        assert!(scope.allow_file(root).is_none());
    }

    #[test]
    fn allow_file_grants_a_new_file_in_an_existing_folder_for_writing_not_reading() {
        let root_dir = temp_dir("allow-file-new");
        let root = root_dir.path();
        let mut scope = AuthorizedScope::default();
        let new_file = root.join("draft.md");
        let canon_new = scope
            .allow_file(&new_file)
            .expect("new file in existing parent should be authorized");
        assert_eq!(
            canon_new,
            dunce::canonicalize(root).unwrap().join("draft.md")
        );
        assert!(scope.is_file_allowed_write(&new_file));
        assert!(!scope.is_file_allowed_read(&new_file));
    }

    #[test]
    fn allow_file_and_allow_path_reject_a_new_file_whose_folder_does_not_exist() {
        let root_dir = temp_dir("allow-file-missing-parent");
        let root = root_dir.path();
        let mut scope = AuthorizedScope::default();
        let missing_parent = root.join("no-such-dir").join("draft.md");
        assert!(scope.allow_file(&missing_parent).is_none());
        assert!(scope.allow_path(&missing_parent).is_none());
    }

    #[test]
    fn allow_path_grants_a_directory_as_the_workspace() {
        let root_dir = temp_dir("allow-path-dir");
        let root = root_dir.path();
        let mut path_scope = AuthorizedScope::default();
        assert_eq!(
            path_scope.allow_path(root),
            Some(dunce::canonicalize(root).unwrap())
        );
        assert!(path_scope.is_dir_allowed(root));
    }

    #[test]
    fn allow_path_grants_an_existing_file_alone() {
        let root_dir = temp_dir("allow-path-file");
        let root = root_dir.path();
        let existing = root.join("existing.md");
        fs::write(&existing, "# Existing").unwrap();
        let mut file_scope = AuthorizedScope::default();
        let expected_existing = dunce::canonicalize(&existing).unwrap();
        assert_eq!(file_scope.allow_path(&existing), Some(expected_existing));
        assert!(file_scope.is_file_allowed_read(&existing));
        assert!(!file_scope.is_dir_allowed(root));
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

        let root_dir = temp_dir("non-utf8-linux");
        let root = root_dir.path();
        let hidden = root.join(OsStr::from_bytes(b".\xff.md"));
        let visible = root.join(OsStr::from_bytes(b"a\xff.md"));
        fs::write(&hidden, "SECRET").unwrap();
        fs::write(&visible, "# Visible").unwrap();

        let scope = scope_over(root);
        assert!(scope.authorize_read(&hidden).is_none());
        assert!(scope.authorize_write(&hidden).is_none());
        assert!(scope.authorize_read(&visible).is_some());
        assert!(scope.authorize_write(&visible).is_some());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_non_utf8_name_is_readable_when_asked_for_but_not_listed_since_a_lossy_name_could_not_open_again(
    ) {
        use std::os::unix::ffi::OsStrExt;

        let root_dir = temp_dir("non-utf8-linux-listing");
        let root = root_dir.path();
        let visible = root.join(OsStr::from_bytes(b"a\xff.md"));
        fs::write(&visible, "# Visible").unwrap();
        let scope = scope_over(root);
        assert!(scope.authorize_read(&visible).is_some());
        let payload = crate::workspace::build_folder_payload(root);
        assert_eq!(payload.files, Vec::new());
    }

    #[test]
    fn refuses_the_filesystem_root_and_the_real_home_folder_as_workspaces() {
        let mut scope = AuthorizedScope::default();
        let fs_root = std::env::current_dir()
            .unwrap()
            .ancestors()
            .last()
            .unwrap()
            .to_path_buf();
        assert!(is_refused_root(&fs_root));
        assert_eq!(scope.allow_dir(&fs_root), None);
        let Some(home) = std::env::home_dir().filter(|h| h.is_dir()) else {
            return;
        };
        assert!(is_refused_root(&home));
        assert_eq!(scope.allow_dir(&home), None);
    }

    #[test]
    fn refuses_home_and_every_folder_above_it_but_not_folders_inside_it() {
        let mut scope = AuthorizedScope::default();
        let base_dir = temp_dir("refuse-home");
        let base = base_dir.path();
        let home = base.join("home");
        let project = home.join("project");
        fs::create_dir_all(&project).unwrap();
        let canon = |p: &Path| dunce::canonicalize(p).unwrap();
        let fake_home = canon(&home);
        assert!(is_too_broad_for_a_workspace(
            &canon(&home),
            Some(&fake_home)
        ));
        assert!(is_too_broad_for_a_workspace(&canon(base), Some(&fake_home)));
        assert!(!is_too_broad_for_a_workspace(
            &canon(&project),
            Some(&fake_home)
        ));
        assert!(!is_too_broad_for_a_workspace(&canon(&project), None));
        assert!(!is_refused_root(&project));
        assert!(scope.allow_dir(&project).is_some());
    }

    #[cfg(unix)]
    const DIRECTORIES_THAT_ARE_OFTEN_MOUNT_POINTS: [&str; 5] =
        ["/dev", "/proc", "/sys", "/System/Volumes/Data", "/Volumes"];

    #[cfg(unix)]
    fn is_on_another_device_than_its_parent_directory(p: &Path) -> bool {
        use std::os::unix::fs::MetadataExt;

        let (Ok(meta), Some(parent)) = (fs::metadata(p), p.parent()) else {
            return false;
        };
        fs::metadata(parent).is_ok_and(|parent_meta| parent_meta.dev() != meta.dev())
    }

    #[cfg(unix)]
    #[test]
    fn refuses_a_mounted_volume_root_found_on_this_machine() {
        let Some(mount) = DIRECTORIES_THAT_ARE_OFTEN_MOUNT_POINTS
            .iter()
            .map(Path::new)
            .find(|p| is_on_another_device_than_its_parent_directory(p))
        else {
            return;
        };
        assert!(
            is_refused_root(mount),
            "{} is a mount point",
            mount.display()
        );
    }

    const DOCUMENT_NAMES: [&str; 3] = ["a.md", "B.MARKDOWN", "notes.txt"];

    const NON_DOCUMENT_NAMES: [&str; 8] = [
        "Makefile",
        "package.json",
        "run.sh",
        "script.js",
        "x.md.bak",
        "page.html",
        "p.HTM",
        "c.xml",
    ];

    fn root_with_documents_and_other_files() -> TempDir {
        let root = temp_dir("doc-ext");
        for name in DOCUMENT_NAMES.iter().chain(&NON_DOCUMENT_NAMES) {
            fs::write(root.path().join(name), "x").unwrap();
        }
        root
    }

    #[test]
    fn root_access_is_limited_to_document_extensions() {
        let root = root_with_documents_and_other_files();
        let scope = scope_over(root.path());
        for name in DOCUMENT_NAMES {
            assert!(
                scope.is_file_allowed_read(&root.path().join(name)),
                "{name}"
            );
            assert!(
                scope.is_file_allowed_write(&root.path().join(name)),
                "{name}"
            );
        }
        assert!(scope.is_file_allowed_write(&root.path().join("new.md")));
        for name in NON_DOCUMENT_NAMES {
            assert!(
                !scope.is_file_allowed_read(&root.path().join(name)),
                "{name}"
            );
            assert!(
                !scope.is_file_allowed_write(&root.path().join(name)),
                "{name}"
            );
        }
        assert!(!scope.is_file_allowed_write(&root.path().join("new.sh")));
    }

    #[test]
    fn a_file_the_user_picked_explicitly_opens_whatever_its_extension() {
        let root = root_with_documents_and_other_files();
        let mut scope = scope_over(root.path());
        scope.allow_file(&root.path().join("Makefile")).unwrap();
        assert!(scope.is_file_allowed_read(&root.path().join("Makefile")));
    }

    struct TwoWorkspacesAndALooseFile {
        a: TempDir,
        b: TempDir,
        loose_file: PathBuf,
        _elsewhere: TempDir,
    }

    fn two_workspaces_and_a_loose_file() -> TwoWorkspacesAndALooseFile {
        let a = temp_dir("replace-a");
        let b = temp_dir("replace-b");
        let elsewhere = temp_dir("replace-file");
        fs::write(a.path().join("a.md"), "a").unwrap();
        fs::write(b.path().join("b.md"), "b").unwrap();
        let loose_file = elsewhere.path().join("x.md");
        fs::write(&loose_file, "x").unwrap();
        TwoWorkspacesAndALooseFile {
            a,
            b,
            loose_file,
            _elsewhere: elsewhere,
        }
    }

    #[test]
    fn opening_a_folder_replaces_earlier_grants() {
        let f = two_workspaces_and_a_loose_file();
        let mut scope = AuthorizedScope::default();
        scope.allow_dir(f.a.path()).unwrap();
        scope.allow_file(&f.loose_file).unwrap();
        assert!(scope.is_file_allowed_read(&f.a.path().join("a.md")));
        assert!(scope.is_file_allowed_read(&f.loose_file));

        scope.allow_dir(f.b.path()).unwrap();
        assert!(scope.is_file_allowed_read(&f.b.path().join("b.md")));
        assert!(!scope.is_file_allowed_read(&f.a.path().join("a.md")));
        assert!(!scope.is_dir_allowed(f.a.path()));
        assert!(!scope.is_file_allowed_read(&f.loose_file));
    }

    #[test]
    fn a_refused_or_missing_folder_leaves_the_current_workspace_in_place() {
        let f = two_workspaces_and_a_loose_file();
        let mut scope = scope_over(f.b.path());
        assert_eq!(scope.allow_dir(Path::new("/")), None);
        assert_eq!(scope.allow_dir(&f.b.path().join("missing")), None);
        assert!(scope.is_file_allowed_read(&f.b.path().join("b.md")));
    }

    #[test]
    fn opening_a_single_file_keeps_the_workspace_so_its_sidebar_stays_usable() {
        let f = two_workspaces_and_a_loose_file();
        let mut scope = scope_over(f.b.path());
        scope.allow_file(&f.loose_file).unwrap();
        assert!(scope.is_file_allowed_read(&f.b.path().join("b.md")));
    }

    #[test]
    fn refused_root_error_says_what_to_do() {
        assert_eq!(
            ScopeError::RefusedRoot.to_string(),
            "Refusing to open a whole drive, volume or home folder: open a folder inside it"
        );
        assert_eq!(
            ScopeError::RefusedRoot.message(Language::named("ja")),
            "ドライブ・ボリューム・ホームフォルダ全体は開けません: その中のフォルダを開いてください"
        );
    }

    #[test]
    fn every_scope_error_reads_from_the_catalog_of_the_chosen_language() {
        let ja = Language::named("ja");
        let en = Language::named("en");
        assert_eq!(
            ScopeError::AccessDenied.message(en),
            "Access denied: the path is outside the authorized workspace"
        );
        assert_eq!(
            ScopeError::AccessDenied.message(ja),
            ja.text("desktop.error.path-outside-workspace")
        );
        for err in [
            ScopeError::AccessDenied,
            ScopeError::RefusedRoot,
            ScopeError::TooLarge {
                size_bytes: 1,
                limit_bytes: 1,
            },
            ScopeError::NotUtf8,
        ] {
            assert_eq!(err.to_string(), err.message(en), "{err:?}");
            assert_ne!(err.message(ja), err.message(en), "{err:?}");
            assert!(!err.message(ja).contains("desktop."), "{err:?}");
        }
        let io = ScopeError::Io(io::Error::from(io::ErrorKind::NotFound));
        assert_eq!(io.message(ja), io.to_string());
    }

    const UTF16_SAMPLE: &str = "# 見出し\nUTF-16 の本文\n";

    fn write_and_read_back(root: &Path, name: &str, bytes: &[u8]) -> Result<String, ScopeError> {
        let path = root.join(name);
        fs::write(&path, bytes).unwrap();
        read_verified(&scope_over(root).authorize_read(&path).unwrap())
    }

    fn utf16_le_with_bom(text: &str) -> Vec<u8> {
        let mut le = vec![0xFF, 0xFE];
        le.extend(text.encode_utf16().flat_map(u16::to_le_bytes));
        le
    }

    #[test]
    fn read_verified_decodes_bom_marked_utf16_le_and_be() {
        let root_dir = temp_dir("read-encodings-utf16");
        let root = root_dir.path();
        let mut be = vec![0xFE, 0xFF];
        be.extend(UTF16_SAMPLE.encode_utf16().flat_map(u16::to_be_bytes));
        assert_eq!(
            write_and_read_back(root, "le.md", &utf16_le_with_bom(UTF16_SAMPLE)).unwrap(),
            UTF16_SAMPLE
        );
        assert_eq!(
            write_and_read_back(root, "be.md", &be).unwrap(),
            UTF16_SAMPLE
        );
    }

    #[test]
    fn read_verified_reads_utf8_with_or_without_its_bom_as_before() {
        let root_dir = temp_dir("read-encodings-utf8");
        let root = root_dir.path();
        assert_eq!(
            write_and_read_back(root, "plain.md", UTF16_SAMPLE.as_bytes()).unwrap(),
            UTF16_SAMPLE
        );
        let bom8 = [&[0xEF, 0xBB, 0xBF][..], UTF16_SAMPLE.as_bytes()].concat();
        assert_eq!(
            write_and_read_back(root, "bom8.md", &bom8).unwrap(),
            format!("\u{feff}{UTF16_SAMPLE}")
        );
    }

    const SHIFT_JIS_MIDASHI: [u8; 6] = [0x8C, 0xA9, 0x8F, 0x6F, 0x82, 0xB5];

    #[test]
    fn read_verified_refuses_shift_jis_and_cut_utf16_instead_of_garbling_them() {
        let root_dir = temp_dir("read-encodings-refused");
        let root = root_dir.path();
        let sjis = [b"# ".as_slice(), &SHIFT_JIS_MIDASHI, b"\n"].concat();
        let err = write_and_read_back(root, "sjis.md", &sjis).unwrap_err();
        assert!(matches!(err, ScopeError::NotUtf8));
        assert_eq!(
            err.to_string(),
            "Cannot read this file: it is not UTF-8 or UTF-16 text (Shift_JIS and other legacy encodings are not converted). Save it as UTF-8 and open it again"
        );
        let le = utf16_le_with_bom(UTF16_SAMPLE);
        assert!(matches!(
            write_and_read_back(root, "odd.md", &le[..le.len() - 1]),
            Err(ScopeError::NotUtf8)
        ));
        let lone_surrogate = [0xFF, 0xFE, 0x00, 0xD8, 0x41, 0x00];
        assert!(matches!(
            write_and_read_back(root, "lone.md", &lone_surrogate),
            Err(ScopeError::NotUtf8)
        ));
    }

    #[test]
    fn read_verified_refuses_files_over_the_size_cap() {
        let root_dir = temp_dir("read-cap");
        let root = root_dir.path();
        let doc = root.join("big.md");
        fs::write(&doc, "x".repeat(100)).unwrap();
        let scope = scope_over(root);
        let auth = scope.authorize_read(&doc).unwrap();

        assert_eq!(
            read_verified_bytes_within(auth.as_path(), 100)
                .unwrap()
                .len(),
            100
        );
        let err = read_verified_bytes_within(auth.as_path(), 99).unwrap_err();
        assert!(matches!(
            err,
            ScopeError::TooLarge {
                size_bytes: 100,
                limit_bytes: 99
            }
        ));
        assert_eq!(MAX_TEXT_FILE_BYTES, 8 * 1024 * 1024);
        let shown = ScopeError::TooLarge {
            size_bytes: 20 * 1024 * 1024,
            limit_bytes: MAX_TEXT_FILE_BYTES,
        }
        .to_string();
        assert_eq!(
            shown,
            "File is too large to open: 20 MB (the limit is 8 MB)"
        );
        let shown_in_japanese = ScopeError::TooLarge {
            size_bytes: 20 * 1024 * 1024,
            limit_bytes: MAX_TEXT_FILE_BYTES,
        }
        .message(Language::named("ja"));
        assert_eq!(
            shown_in_japanese,
            "ファイルが大きすぎて開けません: 20 MB（上限は 8 MB）"
        );
    }
}

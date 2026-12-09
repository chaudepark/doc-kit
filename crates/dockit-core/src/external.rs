//! External links from the Studio preview (#109): the strict check a URL must pass before the
//! desktop app may even ask the user whether to hand it to the OS default browser.
//!
//! Everything here is pure: the `WebView` is not trusted, so the desktop shell runs
//! [`check_external_url`] on whatever string it receives, shows [`ExternalUrl::as_str`] (and only
//! that) in a native confirmation, and opens exactly that string after an explicit 「開く」.

use std::fmt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

/// Longest URL (in bytes, before and after normalization) that is shown or opened.
pub const MAX_EXTERNAL_URL_LEN: usize = 2048;

/// Title of the native confirmation.
pub const EXTERNAL_LINK_TITLE: &str = "外部リンクを開きますか？";
/// The confirmation's button that opens the link. Only this exact answer opens anything.
pub const EXTERNAL_LINK_OPEN: &str = "開く";
/// The confirmation's button that does nothing. It is the dialog's default (first) button.
pub const EXTERNAL_LINK_CANCEL: &str = "キャンセル";

/// Why a URL is not offered for opening. The `Display` text is shown in Studio's toast.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExternalUrlError {
    Empty,
    TooLong,
    /// A control, whitespace, invisible formatting or bidirectional-override character, or `\`.
    HiddenCharacter,
    /// Anything but `http://` / `https://`.
    Scheme,
    Unparseable,
    /// `user:pass@host`: the part before `@` reads like a host and hides the real one.
    UserInfo,
    EmptyHost,
}

impl fmt::Display for ExternalUrlError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Empty => "URL が空です",
            Self::TooLong => "URL が長すぎます（2048 文字まで）",
            Self::HiddenCharacter => "URL に制御文字・空白・見えない文字が含まれています",
            Self::Scheme => "開けるのは http:// と https:// のリンクだけです",
            Self::Unparseable => "URL として読めません",
            Self::UserInfo => "ユーザー名やパスワードを含む URL は開けません",
            Self::EmptyHost => "URL に接続先がありません",
        })
    }
}

impl std::error::Error for ExternalUrlError {}

/// A URL that passed [`check_external_url`], in its normalized ASCII form: the host is lowercase
/// and punycode (`xn--…`), and every non-ASCII or unsafe character elsewhere is percent-encoded,
/// so what the user reads is exactly what the browser receives.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExternalUrl(String);

impl ExternalUrl {
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// The confirmation's message: the full URL, never shortened.
    #[must_use]
    pub fn prompt_message(&self) -> String {
        format!("次の URL を既定のブラウザで開きます:\n\n{}", self.0)
    }
}

/// Characters that are invisible or reorder text, so they could make a URL read as another one.
fn is_hidden(c: char) -> bool {
    c.is_control()
        || c.is_whitespace()
        || c == '\\'
        || matches!(
            c,
            '\u{00AD}'
                | '\u{034F}'
                | '\u{061C}'
                | '\u{115F}'
                | '\u{1160}'
                | '\u{17B4}'
                | '\u{17B5}'
                | '\u{180B}'..='\u{180F}'
                | '\u{200B}'..='\u{200F}'
                | '\u{202A}'..='\u{202E}'
                | '\u{2060}'..='\u{206F}'
                | '\u{3164}'
                | '\u{FE00}'..='\u{FE0F}'
                | '\u{FEFF}'
                | '\u{FFA0}'
                | '\u{FFF0}'..='\u{FFFB}'
                | '\u{E0000}'..='\u{E0FFF}'
        )
}

/// Accept only an absolute `http://` / `https://` URL with a host and no user info, free of
/// control, whitespace, invisible and bidi characters, at most [`MAX_EXTERNAL_URL_LEN`] bytes.
pub fn check_external_url(raw: &str) -> Result<ExternalUrl, ExternalUrlError> {
    if raw.is_empty() {
        return Err(ExternalUrlError::Empty);
    }
    if raw.len() > MAX_EXTERNAL_URL_LEN {
        return Err(ExternalUrlError::TooLong);
    }
    if raw.chars().any(is_hidden) {
        return Err(ExternalUrlError::HiddenCharacter);
    }
    // The scheme is read from the raw text, so lenient forms (`https:host`, `https:/host`) that a
    // parser would repair are refused rather than guessed at.
    let lower = raw.get(..8).unwrap_or(raw).to_ascii_lowercase();
    let after = if lower.starts_with("http://") {
        &raw[7..]
    } else if lower.starts_with("https://") {
        &raw[8..]
    } else {
        return Err(ExternalUrlError::Scheme);
    };
    // `http:///host` would be repaired into `http://host/`; the host must follow `//` directly
    if after.is_empty() || after.starts_with('/') {
        return Err(ExternalUrlError::EmptyHost);
    }
    let url = url::Url::parse(raw).map_err(|_| ExternalUrlError::Unparseable)?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(ExternalUrlError::Scheme);
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(ExternalUrlError::UserInfo);
    }
    if url.host_str().is_none_or(str::is_empty) {
        return Err(ExternalUrlError::EmptyHost);
    }
    let normalized = url.as_str();
    if normalized.len() > MAX_EXTERNAL_URL_LEN {
        return Err(ExternalUrlError::TooLong);
    }
    if !normalized.is_ascii() || normalized.chars().any(is_hidden) {
        return Err(ExternalUrlError::HiddenCharacter);
    }
    Ok(ExternalUrl(normalized.to_owned()))
}

/// Single flight for the confirmation: while one is open every further request is refused, so a
/// page cannot stack dialogs. The [`PromptTicket`] frees the gate when dropped.
#[derive(Debug, Default, Clone)]
pub struct PromptGate(Arc<AtomicBool>);

/// Proof that this request holds the [`PromptGate`]; dropping it lets the next one in.
#[derive(Debug)]
pub struct PromptTicket(Arc<AtomicBool>);

impl PromptGate {
    #[must_use]
    pub fn try_begin(&self) -> Option<PromptTicket> {
        self.0
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .ok()
            .map(|_| PromptTicket(Arc::clone(&self.0)))
    }
}

impl Drop for PromptTicket {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ok(raw: &str) -> String {
        match check_external_url(raw) {
            Ok(url) => url.as_str().to_owned(),
            Err(e) => panic!("expected {raw:?} to be accepted, got {e:?}"),
        }
    }

    fn refused(raw: &str) -> ExternalUrlError {
        match check_external_url(raw) {
            Ok(url) => panic!("expected {raw:?} to be refused, got {url:?}"),
            Err(e) => e,
        }
    }

    #[test]
    fn accepts_http_and_https_in_normalized_ascii_form() {
        assert_eq!(ok("https://example.com"), "https://example.com/");
        assert_eq!(
            ok("http://example.com/a?b=1#c"),
            "http://example.com/a?b=1#c"
        );
        assert_eq!(ok("HTTPS://Example.COM/Path"), "https://example.com/Path");
        assert_eq!(
            ok("https://example.com:8443/x"),
            "https://example.com:8443/x"
        );
        assert_eq!(ok("https://[::1]/"), "https://[::1]/");
        assert_eq!(ok("http://127.0.0.1:4174/"), "http://127.0.0.1:4174/");
        // Non-ASCII path, query and fragment are shown percent-encoded, as the browser gets them
        assert_eq!(
            ok("https://example.com/資料?q=日本#見出し"),
            "https://example.com/%E8%B3%87%E6%96%99?q=%E6%97%A5%E6%9C%AC#%E8%A6%8B%E5%87%BA%E3%81%97"
        );
        // Quotes and angle brackets never reach the OS opener raw
        let quoted = ok("https://example.com/a\"b<c>d`e");
        assert!(!quoted.contains(['"', '<', '>', '`', ' ']), "{quoted}");
    }

    #[test]
    fn shows_lookalike_hosts_in_punycode() {
        // Cyrillic "а" in place of Latin "a": the confirmation must not read "apple.com"
        assert_eq!(ok("https://\u{0430}pple.com/"), "https://xn--pple-43d.com/");
        assert_eq!(
            ok("https://例え.テスト/"),
            "https://xn--r8jz45g.xn--zckzah/"
        );
        // Full-width letters fold to the ASCII host they really are
        assert_eq!(ok("https://ｅｘａｍｐｌｅ.com/"), "https://example.com/");
        // Percent-encoded host bytes are decoded into the real host
        assert_eq!(ok("https://ex%61mple.com/"), "https://example.com/");
        for raw in ["https://\u{0430}pple.com/", "https://例え.テスト/x?y=ü"] {
            assert!(ok(raw).is_ascii(), "{raw}");
        }
    }

    #[test]
    fn refuses_other_schemes() {
        for raw in [
            "javascript:alert(1)",
            "JavaScript:alert(1)",
            "data:text/html,<script>alert(1)</script>",
            "file:///etc/passwd",
            "file://server/share",
            "smb://server/share",
            "ftp://example.com/",
            "vbscript:msgbox",
            "mailto:a@example.com",
            "x-apple.systempreferences:com.apple.preference",
            "ms-settings:privacy",
            "vscode://file/etc/passwd",
            "tauri://localhost/",
            "about:blank",
            "//example.com/",
            "example.com",
            "/etc/passwd",
            "../README.md",
            // Lenient forms a parser would repair into http(s) are refused, not guessed at
            "https:example.com",
            "https:/example.com",
        ] {
            assert_eq!(refused(raw), ExternalUrlError::Scheme, "{raw}");
        }
    }

    #[test]
    fn refuses_user_info_that_hides_the_host() {
        for raw in [
            "https://user:pass@example.com/",
            "https://user@example.com/",
            "https://example.com@evil.example/",
            "https://:pw@example.com/",
            "http://apple.com%40evil.example@evil.example/",
        ] {
            assert_eq!(refused(raw), ExternalUrlError::UserInfo, "{raw}");
        }
    }

    #[test]
    fn refuses_control_whitespace_bidi_and_invisible_characters() {
        for raw in [
            "https://example.com/\r\nSet-Cookie:x",
            "https://example.com/\n",
            "https://exa\tmple.com/",
            " https://example.com/",
            "https://example.com/ ",
            "https://example.com/a b",
            "https://example.com/\u{0000}",
            "https://example.com/\u{007F}",
            "https://example.com/\u{0085}",
            "https://example.com/\u{00A0}",
            "https://example.com/\u{3000}",
            "https://example.com/\u{2028}",
            // Right-to-left override: ".../<U+202E>gpj.exe" is displayed as ".../exe.jpg"
            "https://example.com/\u{202E}gpj.exe",
            "https://\u{202E}moc.elpmaxe/",
            "https://example.com/\u{2066}x\u{2069}",
            "https://example.com/\u{200F}",
            "https://example.com/\u{061C}",
            "https://exa\u{200B}mple.com/",
            "https://example.com/\u{FEFF}",
            "https://example.com/\u{00AD}",
            "https://example.com\\@evil.example/",
            "https:\\\\example.com\\",
        ] {
            assert_eq!(
                refused(raw),
                ExternalUrlError::HiddenCharacter,
                "{}",
                raw.escape_debug()
            );
        }
    }

    #[test]
    fn refuses_empty_unparseable_hostless_and_overlong() {
        assert_eq!(refused(""), ExternalUrlError::Empty);
        for raw in [
            "https://",
            "http://:80/",
            "http:///example.com",
            "https://exa mple.com/",
            "https://[::1/",
            "http://example.com:99999/",
        ] {
            assert!(
                matches!(
                    refused(raw),
                    ExternalUrlError::Unparseable
                        | ExternalUrlError::EmptyHost
                        | ExternalUrlError::HiddenCharacter
                ),
                "{raw}"
            );
        }
        let base = "https://example.com/";
        let at_limit = format!("{base}{}", "a".repeat(MAX_EXTERNAL_URL_LEN - base.len()));
        assert_eq!(ok(&at_limit).len(), MAX_EXTERNAL_URL_LEN);
        let over = format!("{at_limit}a");
        assert_eq!(refused(&over), ExternalUrlError::TooLong);
        assert_eq!(
            refused(&format!("{base}{}", "a".repeat(100_000))),
            ExternalUrlError::TooLong
        );
        // Short enough as typed, too long once percent-encoded: refused, never cut short
        let grows = format!("{base}{}", "資".repeat(600));
        assert!(grows.len() <= MAX_EXTERNAL_URL_LEN);
        assert_eq!(refused(&grows), ExternalUrlError::TooLong);
    }

    #[test]
    fn prompt_shows_the_whole_normalized_url() {
        let long = format!("https://\u{0430}pple.com/{}", "x".repeat(1900));
        let url = check_external_url(&long).expect("accepted");
        let message = url.prompt_message();
        assert!(message.starts_with("次の URL を既定のブラウザで開きます:\n\n"));
        assert!(message.ends_with(url.as_str()), "never truncated");
        assert!(message.contains("https://xn--pple-43d.com/"));
        assert_eq!(EXTERNAL_LINK_TITLE, "外部リンクを開きますか？");
        assert_eq!(
            (EXTERNAL_LINK_OPEN, EXTERNAL_LINK_CANCEL),
            ("開く", "キャンセル")
        );
        // Every refusal has a Japanese reason for Studio's toast
        for e in [
            ExternalUrlError::Empty,
            ExternalUrlError::TooLong,
            ExternalUrlError::HiddenCharacter,
            ExternalUrlError::Scheme,
            ExternalUrlError::Unparseable,
            ExternalUrlError::UserInfo,
            ExternalUrlError::EmptyHost,
        ] {
            assert!(!e.to_string().is_ascii(), "{e:?}");
        }
    }

    #[test]
    fn one_confirmation_at_a_time() {
        let gate = PromptGate::default();
        let first = gate.try_begin().expect("first request gets the dialog");
        assert!(
            gate.try_begin().is_none(),
            "a second request is refused while it is open"
        );
        let shared = gate.clone();
        assert!(shared.try_begin().is_none(), "clones share the one gate");
        drop(first);
        let again = shared.try_begin().expect("free once the dialog closed");
        assert!(gate.try_begin().is_none());
        drop(again);
        assert!(gate.try_begin().is_some());
    }
}

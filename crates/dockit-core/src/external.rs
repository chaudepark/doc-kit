use std::fmt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use icu_properties::props::{BidiControl, DefaultIgnorableCodePoint, GeneralCategory};
use icu_properties::{CodePointMapData, CodePointSetData};

use crate::i18n::Language;

pub const MAX_EXTERNAL_URL_LEN: usize = 2048;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExternalUrlError {
    Empty,
    TooLong,
    HiddenCharacter,
    Scheme,
    Unparseable,
    UserInfo,
    EmptyHost,
}

impl ExternalUrlError {
    #[must_use]
    pub fn message(self, lang: Language) -> String {
        match self {
            Self::Empty => lang.text("desktop.error.url.empty"),
            Self::TooLong => lang.fill(
                "desktop.error.url.too-long",
                &[("limit", &MAX_EXTERNAL_URL_LEN.to_string())],
            ),
            Self::HiddenCharacter => lang.text("desktop.error.url.hidden-character"),
            Self::Scheme => lang.text("desktop.error.url.scheme"),
            Self::Unparseable => lang.text("desktop.error.url.unparseable"),
            Self::UserInfo => lang.text("desktop.error.url.user-info"),
            Self::EmptyHost => lang.text("desktop.error.url.empty-host"),
        }
    }
}

impl fmt::Display for ExternalUrlError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message(Language::default()))
    }
}

impl std::error::Error for ExternalUrlError {}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExternalUrl(String);

impl ExternalUrl {
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }

    #[must_use]
    pub fn prompt_message(&self, lang: Language) -> String {
        lang.fill("desktop.dialog.external.message", &[("url", &self.0)])
    }
}

fn could_hide_or_reorder_url_text(c: char) -> bool {
    c.is_control()
        || c.is_whitespace()
        || c == '\\'
        || CodePointSetData::new::<DefaultIgnorableCodePoint>().contains(c)
        || CodePointSetData::new::<BidiControl>().contains(c)
        || CodePointMapData::<GeneralCategory>::new().get(c) == GeneralCategory::Format
}

fn check_text_as_typed(raw: &str) -> Result<(), ExternalUrlError> {
    if raw.is_empty() {
        return Err(ExternalUrlError::Empty);
    }
    if raw.len() > MAX_EXTERNAL_URL_LEN {
        return Err(ExternalUrlError::TooLong);
    }
    if raw.chars().any(could_hide_or_reorder_url_text) {
        return Err(ExternalUrlError::HiddenCharacter);
    }
    Ok(())
}

fn text_after_http_or_https_scheme_as_typed_without_lenient_repair(typed: &str) -> Option<&str> {
    let lower = typed.get(..8).unwrap_or(typed).to_ascii_lowercase();
    if lower.starts_with("http://") {
        return Some(&typed[7..]);
    }
    lower.starts_with("https://").then(|| &typed[8..])
}

fn host_follows_the_double_slash_directly(after_scheme: &str) -> bool {
    !after_scheme.is_empty() && !after_scheme.starts_with('/')
}

fn check_parsed_url(url: &url::Url) -> Result<(), ExternalUrlError> {
    if !matches!(url.scheme(), "http" | "https") {
        return Err(ExternalUrlError::Scheme);
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(ExternalUrlError::UserInfo);
    }
    if url.host_str().is_none_or(str::is_empty) {
        return Err(ExternalUrlError::EmptyHost);
    }
    Ok(())
}

fn check_normalized_text_shown_and_opened(normalized: &str) -> Result<(), ExternalUrlError> {
    if normalized.len() > MAX_EXTERNAL_URL_LEN {
        return Err(ExternalUrlError::TooLong);
    }
    if !normalized.is_ascii() || normalized.chars().any(could_hide_or_reorder_url_text) {
        return Err(ExternalUrlError::HiddenCharacter);
    }
    Ok(())
}

pub fn check_external_url(raw: &str) -> Result<ExternalUrl, ExternalUrlError> {
    check_text_as_typed(raw)?;
    let after_scheme = text_after_http_or_https_scheme_as_typed_without_lenient_repair(raw)
        .ok_or(ExternalUrlError::Scheme)?;
    if !host_follows_the_double_slash_directly(after_scheme) {
        return Err(ExternalUrlError::EmptyHost);
    }
    let url = url::Url::parse(raw).map_err(|_| ExternalUrlError::Unparseable)?;
    check_parsed_url(&url)?;
    check_normalized_text_shown_and_opened(url.as_str())?;
    Ok(ExternalUrl(url.as_str().to_owned()))
}

#[derive(Debug, Default, Clone)]
pub struct PromptGate(Arc<AtomicBool>);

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
    }

    #[test]
    fn shows_a_non_ascii_path_query_and_fragment_percent_encoded_as_the_browser_gets_them() {
        assert_eq!(
            ok("https://example.com/資料?q=日本#見出し"),
            "https://example.com/%E8%B3%87%E6%96%99?q=%E6%97%A5%E6%9C%AC#%E8%A6%8B%E5%87%BA%E3%81%97"
        );
    }

    #[test]
    fn quotes_and_angle_brackets_never_reach_the_os_opener_raw() {
        let quoted = ok("https://example.com/a\"b<c>d`e");
        assert!(!quoted.contains(['"', '<', '>', '`', ' ']), "{quoted}");
    }

    #[test]
    fn shows_a_cyrillic_lookalike_host_in_punycode_so_it_does_not_read_as_the_latin_one() {
        assert_eq!(ok("https://\u{0430}pple.com/"), "https://xn--pple-43d.com/");
    }

    #[test]
    fn shows_lookalike_hosts_in_punycode() {
        assert_eq!(
            ok("https://例え.テスト/"),
            "https://xn--r8jz45g.xn--zckzah/"
        );
        for raw in ["https://\u{0430}pple.com/", "https://例え.テスト/x?y=ü"] {
            assert!(ok(raw).is_ascii(), "{raw}");
        }
    }

    #[test]
    fn folds_full_width_host_letters_to_the_ascii_host_they_really_are() {
        assert_eq!(ok("https://ｅｘａｍｐｌｅ.com/"), "https://example.com/");
    }

    #[test]
    fn decodes_percent_encoded_host_bytes_into_the_real_host() {
        assert_eq!(ok("https://ex%61mple.com/"), "https://example.com/");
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
        ] {
            assert_eq!(refused(raw), ExternalUrlError::Scheme, "{raw}");
        }
    }

    #[test]
    fn refuses_lenient_scheme_forms_a_parser_would_repair_instead_of_guessing() {
        for raw in ["https:example.com", "https:/example.com"] {
            assert_eq!(refused(raw), ExternalUrlError::Scheme, "{raw}");
        }
    }

    #[test]
    fn refuses_a_slash_where_the_host_should_follow_the_double_slash() {
        for raw in ["http:///example.com", "https:////example.com/", "https://"] {
            assert_eq!(refused(raw), ExternalUrlError::EmptyHost, "{raw}");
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

    const RIGHT_TO_LEFT_OVERRIDE_SHOWING_GPJ_EXE_AS_EXE_JPG: &str =
        "https://example.com/\u{202E}gpj.exe";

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
            RIGHT_TO_LEFT_OVERRIDE_SHOWING_GPJ_EXE_AS_EXE_JPG,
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
    fn refuses_the_shorthand_format_and_musical_symbol_controls_the_host_parser_drops() {
        let invisible = ('\u{1BCA0}'..='\u{1BCA3}').chain('\u{1D173}'..='\u{1D17A}');
        let in_host_and_path = invisible.flat_map(|c| {
            [
                format!("https://exa{c}mple.com/"),
                format!("https://example.com/{c}x"),
            ]
        });
        for raw in in_host_and_path {
            assert_eq!(
                refused(&raw),
                ExternalUrlError::HiddenCharacter,
                "{}",
                raw.escape_unicode()
            );
        }
    }

    const CODE_POINTS_REFUSED_BY_THE_HAND_LIST_THE_UNICODE_PROPERTIES_REPLACED: [(char, char); 17] = [
        ('\u{00AD}', '\u{00AD}'),
        ('\u{034F}', '\u{034F}'),
        ('\u{061C}', '\u{061C}'),
        ('\u{115F}', '\u{1160}'),
        ('\u{17B4}', '\u{17B5}'),
        ('\u{180B}', '\u{180F}'),
        ('\u{200B}', '\u{200F}'),
        ('\u{202A}', '\u{202E}'),
        ('\u{2060}', '\u{206F}'),
        ('\u{3164}', '\u{3164}'),
        ('\u{FE00}', '\u{FE0F}'),
        ('\u{FEFF}', '\u{FEFF}'),
        ('\u{FFA0}', '\u{FFA0}'),
        ('\u{FFF0}', '\u{FFFB}'),
        ('\u{E0000}', '\u{E0FFF}'),
        ('\u{0000}', '\u{001F}'),
        ('\u{007F}', '\u{009F}'),
    ];

    #[test]
    fn every_code_point_the_former_hand_list_refused_is_still_refused() {
        let every = CODE_POINTS_REFUSED_BY_THE_HAND_LIST_THE_UNICODE_PROPERTIES_REPLACED
            .iter()
            .flat_map(|&(first, last)| first..=last);
        for c in every {
            let raw = format!("https://example.com/a{c}b");
            assert_eq!(
                refused(&raw),
                ExternalUrlError::HiddenCharacter,
                "{}",
                raw.escape_unicode()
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
    }

    #[test]
    fn refuses_a_url_short_enough_as_typed_but_too_long_once_percent_encoded_never_cut_short() {
        let grows = format!("https://example.com/{}", "資".repeat(600));
        assert!(grows.len() <= MAX_EXTERNAL_URL_LEN);
        assert_eq!(refused(&grows), ExternalUrlError::TooLong);
    }

    #[test]
    fn prompt_shows_the_whole_normalized_url() {
        let long = format!("https://\u{0430}pple.com/{}", "x".repeat(1900));
        let url = check_external_url(&long).expect("accepted");
        let message = url.prompt_message(Language::named("ja"));
        assert!(message.starts_with("次の URL を既定のブラウザで開きます:\n\n"));
        assert!(message.ends_with(url.as_str()), "never truncated");
        assert!(message.contains("https://xn--pple-43d.com/"));
        let english = url.prompt_message(Language::named("en"));
        assert!(english.starts_with("This URL will open in your default browser:\n\n"));
        assert!(english.ends_with(url.as_str()), "never truncated");
    }

    const EVERY_REFUSAL: [ExternalUrlError; 7] = [
        ExternalUrlError::Empty,
        ExternalUrlError::TooLong,
        ExternalUrlError::HiddenCharacter,
        ExternalUrlError::Scheme,
        ExternalUrlError::Unparseable,
        ExternalUrlError::UserInfo,
        ExternalUrlError::EmptyHost,
    ];

    #[test]
    fn every_refusal_has_a_reason_in_each_catalog_language_for_studios_toast() {
        let ja = Language::named("ja");
        let en = Language::named("en");
        for e in EVERY_REFUSAL {
            assert!(!e.message(ja).is_ascii(), "{e:?}");
            assert!(e.message(en).is_ascii(), "{e:?}");
            assert!(!e.message(en).starts_with("desktop."), "{e:?}");
            assert_eq!(e.to_string(), e.message(en), "{e:?}");
        }
        assert_eq!(
            ExternalUrlError::TooLong.message(ja),
            "URL が長すぎます（2048 文字まで）"
        );
        assert_eq!(
            ExternalUrlError::Scheme.message(ja),
            "開けるのは http:// と https:// のリンクだけです"
        );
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

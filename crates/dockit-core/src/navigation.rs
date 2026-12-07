//! Pure-Rust main-frame navigation allowlist for `doc-kit Studio`.
//!
//! Used by `desktop/src-tauri`'s Tauri `on_navigation` plugin hook as the
//! main-frame navigation guard. Iframe navigation isolation is enforced
//! independently at the engine CSP layer via `frame-src 'none'`.

/// Exact-match navigation allowlist for the specified OS target.
///
/// Tauri normalizes `Url::as_str()` before passing it to `on_navigation`:
/// - macOS / Linux custom protocol uses `tauri://localhost/`
/// - Windows custom protocol (without `useHttpsScheme`) uses `http://tauri.localhost/`
/// - `about:blank` and `about:srcdoc` (plus in-document fragments `about:srcdoc#...` and
///   `WebKit`'s percent-encoded `about:srcdoc%23...`) are emitted when initializing the preview
///   `<iframe>` or scrolling to an in-page `#heading` anchor via `location.hash`.
///
/// Any main-frame fragment (`tauri://localhost/#...`), subpath (`/other.md`), external scheme
/// (`http(s)://`, `file://`, `javascript:`, `data:`), or unused scheme (`https://tauri.localhost/`)
/// is denied.
#[must_use]
pub fn is_allowed_webview_navigation_for_os(url: &str, is_windows: bool) -> bool {
    if url == "about:blank"
        || url == "about:srcdoc"
        || url.starts_with("about:srcdoc#")
        || url.starts_with("about:srcdoc%23")
    {
        return true;
    }
    if is_windows {
        matches!(
            url,
            "http://tauri.localhost/" | "http://tauri.localhost/index.html"
        )
    } else {
        matches!(url, "tauri://localhost/" | "tauri://localhost/index.html")
    }
}

/// Exact-match navigation allowlist for the current compilation target OS.
#[must_use]
pub fn is_allowed_webview_navigation(url: &str) -> bool {
    is_allowed_webview_navigation_for_os(url, cfg!(target_os = "windows"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_only_exact_platform_root_and_srcdoc() {
        // macOS / Linux
        assert!(is_allowed_webview_navigation_for_os(
            "tauri://localhost/",
            false
        ));
        assert!(is_allowed_webview_navigation_for_os(
            "tauri://localhost/index.html",
            false
        ));
        assert!(is_allowed_webview_navigation_for_os("about:srcdoc", false));
        assert!(is_allowed_webview_navigation_for_os(
            "about:srcdoc#features",
            false
        ));
        assert!(is_allowed_webview_navigation_for_os(
            "about:srcdoc%23%E7%94%A8%E8%AA%9E%E9%9B%86",
            false
        ));
        assert!(is_allowed_webview_navigation_for_os("about:blank", false));
        assert!(!is_allowed_webview_navigation_for_os(
            "http://tauri.localhost/",
            false
        ));

        // Windows
        assert!(is_allowed_webview_navigation_for_os(
            "http://tauri.localhost/",
            true
        ));
        assert!(is_allowed_webview_navigation_for_os(
            "http://tauri.localhost/index.html",
            true
        ));
        assert!(is_allowed_webview_navigation_for_os("about:srcdoc", true));
        assert!(is_allowed_webview_navigation_for_os(
            "about:srcdoc#features",
            true
        ));
        assert!(is_allowed_webview_navigation_for_os(
            "about:srcdoc%23x",
            true
        ));
        assert!(is_allowed_webview_navigation_for_os("about:blank", true));
        assert!(!is_allowed_webview_navigation_for_os(
            "tauri://localhost/",
            true
        ));
    }

    #[test]
    fn denies_fragments_subpaths_external_and_dangerous_urls() {
        let denied = [
            "tauri://localhost/#",
            "tauri://localhost/#features",
            "tauri://localhost/other.md",
            "tauri://localhost/?q=1",
            "http://tauri.localhost/#features",
            "http://tauri.localhost/other.md",
            "https://tauri.localhost/",
            "about:srcdoc-evil",
            "https://example.com/",
            "http://127.0.0.1:4174/",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,<script>alert(1)</script>",
            "",
        ];
        for is_win in [false, true] {
            for url in denied {
                assert!(
                    !is_allowed_webview_navigation_for_os(url, is_win),
                    "expected denied (windows={is_win}): {url}"
                );
            }
        }
    }
}

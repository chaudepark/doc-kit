const PREVIEW_IFRAME_DOCUMENTS: [&str; 2] = ["about:blank", "about:srcdoc"];

const PREVIEW_IFRAME_FRAGMENT_PREFIXES_PLAIN_AND_WEBKIT_PERCENT_ENCODED: [&str; 2] =
    ["about:srcdoc#", "about:srcdoc%23"];

const MACOS_AND_LINUX_APP_ROOTS: [&str; 2] = ["tauri://localhost/", "tauri://localhost/index.html"];

const WINDOWS_APP_ROOTS_WITHOUT_HTTPS_SCHEME: [&str; 2] = [
    "http://tauri.localhost/",
    "http://tauri.localhost/index.html",
];

fn is_preview_iframe_navigation(url: &str) -> bool {
    PREVIEW_IFRAME_DOCUMENTS.contains(&url)
        || PREVIEW_IFRAME_FRAGMENT_PREFIXES_PLAIN_AND_WEBKIT_PERCENT_ENCODED
            .iter()
            .any(|prefix| url.starts_with(prefix))
}

fn app_roots_for_os(is_windows: bool) -> [&'static str; 2] {
    if is_windows {
        WINDOWS_APP_ROOTS_WITHOUT_HTTPS_SCHEME
    } else {
        MACOS_AND_LINUX_APP_ROOTS
    }
}

#[must_use]
pub fn is_allowed_webview_navigation_for_os(url: &str, is_windows: bool) -> bool {
    is_preview_iframe_navigation(url) || app_roots_for_os(is_windows).contains(&url)
}

#[must_use]
pub fn is_allowed_webview_navigation(url: &str) -> bool {
    is_allowed_webview_navigation_for_os(url, cfg!(target_os = "windows"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn refused_on(urls: &[&'static str], is_windows: bool) -> Vec<&'static str> {
        urls.iter()
            .copied()
            .filter(|url| !is_allowed_webview_navigation_for_os(url, is_windows))
            .collect()
    }

    fn allowed_on(urls: &[&'static str], is_windows: bool) -> Vec<&'static str> {
        urls.iter()
            .copied()
            .filter(|url| is_allowed_webview_navigation_for_os(url, is_windows))
            .collect()
    }

    const PREVIEW_IFRAME_URLS: [&str; 5] = [
        "about:srcdoc",
        "about:srcdoc#features",
        "about:srcdoc%23%E7%94%A8%E8%AA%9E%E9%9B%86",
        "about:srcdoc%23x",
        "about:blank",
    ];

    #[test]
    fn allows_only_the_exact_macos_and_linux_app_root_and_the_preview_iframe() {
        let allowed = [
            ["tauri://localhost/", "tauri://localhost/index.html"].as_slice(),
            &PREVIEW_IFRAME_URLS,
        ]
        .concat();
        assert_eq!(refused_on(&allowed, false), Vec::<&str>::new());
        assert_eq!(
            allowed_on(&["http://tauri.localhost/"], false),
            Vec::<&str>::new()
        );
    }

    #[test]
    fn allows_only_the_exact_windows_app_root_and_the_preview_iframe() {
        let allowed = [
            [
                "http://tauri.localhost/",
                "http://tauri.localhost/index.html",
            ]
            .as_slice(),
            &PREVIEW_IFRAME_URLS,
        ]
        .concat();
        assert_eq!(refused_on(&allowed, true), Vec::<&str>::new());
        assert_eq!(
            allowed_on(&["tauri://localhost/"], true),
            Vec::<&str>::new()
        );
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
        assert_eq!(allowed_on(&denied, false), Vec::<&str>::new());
        assert_eq!(allowed_on(&denied, true), Vec::<&str>::new());
    }
}

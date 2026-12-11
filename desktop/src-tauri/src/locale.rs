use dockit_core::{locale_tags_from_env, Language};

#[cfg(target_os = "macos")]
fn os_locale_tags() -> Vec<String> {
    objc2_foundation::NSLocale::preferredLanguages()
        .iter()
        .map(|tag| tag.to_string())
        .collect()
}

#[cfg(not(target_os = "macos"))]
fn os_locale_tags() -> Vec<String> {
    Vec::new()
}

pub fn os_language() -> Language {
    Language::negotiate(
        os_locale_tags()
            .into_iter()
            .chain(locale_tags_from_env(|name| std::env::var(name).ok())),
    )
}

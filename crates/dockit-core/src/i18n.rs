use std::collections::HashMap;
use std::sync::{OnceLock, RwLock};

const CATALOG_SOURCES: &[(&str, &str)] = &[
    ("en", include_str!("../../../packages/cli/i18n/en.json")),
    ("ja", include_str!("../../../packages/cli/i18n/ja.json")),
];

pub const BASE_LANGUAGE: &str = "en";

const LOCALE_ENV_IN_GETTEXT_ORDER: [&str; 4] = ["LANGUAGE", "LC_ALL", "LC_MESSAGES", "LANG"];

type Catalog = HashMap<String, String>;

fn catalogs() -> &'static [(&'static str, Catalog)] {
    static PARSED: OnceLock<Vec<(&'static str, Catalog)>> = OnceLock::new();
    PARSED.get_or_init(|| {
        CATALOG_SOURCES
            .iter()
            .map(|(lang, source)| (*lang, serde_json::from_str(source).unwrap_or_default()))
            .collect()
    })
}

fn catalog(lang: &str) -> Option<&'static Catalog> {
    catalogs()
        .iter()
        .find(|(code, _)| *code == lang)
        .map(|(_, catalog)| catalog)
}

#[must_use]
pub fn languages() -> Vec<&'static str> {
    catalogs().iter().map(|(code, _)| *code).collect()
}

fn catalog_named(tag: &str) -> Option<&'static str> {
    let wanted = tag
        .split(['.', '@'])
        .next()
        .unwrap_or_default()
        .replace('_', "-")
        .to_lowercase();
    let primary = wanted.split('-').next().unwrap_or_default();
    let codes = languages();
    codes
        .iter()
        .find(|code| code.to_lowercase() == wanted)
        .or_else(|| codes.iter().find(|code| code.to_lowercase() == primary))
        .copied()
}

#[must_use]
pub fn fill_template(template: &str, params: &[(&str, &str)]) -> String {
    let mut out = String::with_capacity(template.len());
    let mut rest = template;
    while let Some(open) = rest.find('{') {
        out.push_str(&rest[..open]);
        let after = &rest[open + 1..];
        let name_len = after
            .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
            .unwrap_or(after.len());
        let value = (name_len > 0 && after[name_len..].starts_with('}'))
            .then(|| params.iter().find(|(name, _)| *name == &after[..name_len]))
            .flatten();
        let Some((_, value)) = value else {
            out.push('{');
            rest = after;
            continue;
        };
        out.push_str(value);
        rest = &after[name_len + 1..];
    }
    out.push_str(rest);
    out
}

#[must_use]
pub fn locale_tags_from_env(var: impl Fn(&str) -> Option<String>) -> Vec<String> {
    LOCALE_ENV_IN_GETTEXT_ORDER
        .iter()
        .filter_map(|name| var(name))
        .flat_map(|value| {
            value
                .split(':')
                .filter(|tag| !tag.is_empty())
                .map(str::to_owned)
                .collect::<Vec<_>>()
        })
        .collect()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Language(&'static str);

impl Default for Language {
    fn default() -> Self {
        Self(BASE_LANGUAGE)
    }
}

impl Language {
    #[must_use]
    pub fn negotiate<I, S>(tags: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: AsRef<str>,
    {
        tags.into_iter()
            .find_map(|tag| catalog_named(tag.as_ref()))
            .map_or_else(Self::default, Self)
    }

    #[must_use]
    pub fn named(code: &str) -> Self {
        Self::negotiate([code])
    }

    #[must_use]
    pub fn code(self) -> &'static str {
        self.0
    }

    #[must_use]
    pub fn template(self, key: &str) -> &'static str {
        catalog(self.0)
            .and_then(|own| own.get(key))
            .or_else(|| catalog(BASE_LANGUAGE).and_then(|base| base.get(key)))
            .map_or("", String::as_str)
    }

    #[must_use]
    pub fn text(self, key: &str) -> String {
        self.fill(key, &[])
    }

    #[must_use]
    pub fn fill(self, key: &str, params: &[(&str, &str)]) -> String {
        match self.template(key) {
            "" => key.to_owned(),
            template => fill_template(template, params),
        }
    }
}

#[derive(Debug, Default)]
pub struct LanguageSetting(RwLock<Language>);

impl LanguageSetting {
    #[must_use]
    pub fn new(language: Language) -> Self {
        Self(RwLock::new(language))
    }

    #[must_use]
    pub fn get(&self) -> Language {
        self.0
            .read()
            .map_or_else(|_| Language::default(), |lang| *lang)
    }

    pub fn set(&self, language: Language) {
        if let Ok(mut current) = self.0.write() {
            *current = language;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_catalog_file_in_packages_cli_i18n_is_embedded_with_english_first_as_the_base() {
        let on_disk: Vec<String> = std::fs::read_dir(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../packages/cli/i18n"
        ))
        .unwrap()
        .filter_map(|entry| {
            let name = entry.unwrap().file_name().into_string().unwrap();
            name.strip_suffix(".json").map(str::to_owned)
        })
        .collect();
        let mut sorted = on_disk.clone();
        sorted.sort();
        assert_eq!(languages(), sorted);
        assert_eq!(Language::default().code(), BASE_LANGUAGE);
        assert_eq!(BASE_LANGUAGE, "en");
    }

    #[test]
    fn every_embedded_catalog_parses_as_flat_text() {
        for lang in languages() {
            let language = Language::named(lang);
            assert_eq!(language.code(), lang);
            assert_ne!(language.text("language.name"), "language.name", "{lang}");
        }
        assert_eq!(Language::named("en").text("language.name"), "English");
        assert_eq!(Language::named("ja").text("language.name"), "日本語");
    }

    fn negotiated(tags: &[&str]) -> &'static str {
        Language::negotiate(tags).code()
    }

    #[test]
    fn os_locale_tags_pick_the_first_language_with_a_catalog_by_exact_name_or_primary_subtag() {
        let cases: [(&[&str], &str); 10] = [
            (&["ja-JP"], "ja"),
            (&["ja_JP.UTF-8"], "ja"),
            (&["ja-Jpan-JP"], "ja"),
            (&["JA"], "ja"),
            (&["fr-FR"], "en"),
            (&["fr-FR", "ja-JP", "en-US"], "ja"),
            (&["fr-FR", "en-GB", "ja"], "en"),
            (&["C", "POSIX", ""], "en"),
            (&["en_US@euro"], "en"),
            (&[], "en"),
        ];
        for (tags, want) in cases {
            assert_eq!(negotiated(tags), want, "{tags:?}");
        }
    }

    #[test]
    fn a_language_code_from_studio_names_a_catalog_and_anything_else_is_english() {
        assert_eq!(Language::named("ja").code(), "ja");
        assert_eq!(Language::named("en").code(), "en");
        assert_eq!(Language::named("ja-JP").code(), "ja");
        assert_eq!(Language::named("fr").code(), "en");
        assert_eq!(Language::named("").code(), "en");
        assert_eq!(Language::named("../en").code(), "en");
    }

    fn env(vars: &'static [(&'static str, &'static str)]) -> impl Fn(&str) -> Option<String> {
        move |name| {
            vars.iter()
                .find(|(key, _)| *key == name)
                .map(|(_, value)| (*value).to_owned())
        }
    }

    #[test]
    fn locale_tags_from_env_follow_the_gettext_order_and_split_language_lists() {
        assert_eq!(
            locale_tags_from_env(env(&[
                ("LANG", "en_US.UTF-8"),
                ("LC_MESSAGES", "fr_FR.UTF-8"),
                ("LC_ALL", "ja_JP.UTF-8"),
                ("LANGUAGE", "de:ja"),
            ])),
            ["de", "ja", "ja_JP.UTF-8", "fr_FR.UTF-8", "en_US.UTF-8"]
        );
        assert_eq!(
            locale_tags_from_env(env(&[("LANG", "ja_JP.UTF-8"), ("LC_ALL", "")])),
            ["ja_JP.UTF-8"]
        );
        assert_eq!(locale_tags_from_env(env(&[])), Vec::<String>::new());
        assert_eq!(
            Language::negotiate(locale_tags_from_env(env(&[("LANG", "ja_JP.UTF-8")]))).code(),
            "ja"
        );
        assert_eq!(
            Language::negotiate(locale_tags_from_env(env(&[("LANG", "fr_FR.UTF-8")]))).code(),
            "en"
        );
    }

    #[test]
    fn text_falls_back_to_english_then_to_the_key_and_fills_named_placeholders() {
        let ja = Language::named("ja");
        assert_eq!(ja.text("desktop.menu.title.file"), "ファイル");
        assert_eq!(
            Language::named("en").text("desktop.menu.title.file"),
            "File"
        );
        assert_eq!(ja.text("no.such.key"), "no.such.key");
        assert_eq!(
            ja.fill("desktop.menu.app-quit", &[("app", "doc-kit Studio")]),
            "doc-kit Studio を終了"
        );
        assert_eq!(
            Language::named("en").fill("desktop.menu.app-quit", &[("app", "doc-kit Studio")]),
            "Quit doc-kit Studio"
        );
        assert_eq!(
            fill_template("{a} {b} {a} {c-d} {}", &[("a", "1"), ("b", "{a}")]),
            "1 {a} 1 {c-d} {}"
        );
        assert_eq!(
            fill_template("{unclosed", &[("unclosed", "x")]),
            "{unclosed"
        );
    }

    #[test]
    fn the_language_setting_starts_in_english_and_keeps_the_last_choice() {
        let setting = LanguageSetting::default();
        assert_eq!(setting.get().code(), "en");
        setting.set(Language::named("ja"));
        assert_eq!(setting.get().code(), "ja");
        let from_os = LanguageSetting::new(Language::negotiate(["ja-JP"]));
        assert_eq!(from_os.get().code(), "ja");
    }
}

type Theme = 'light' | 'dark';
type Language = 'ja' | 'en';

const THEME_KEY = 'dk-web-theme';
const LANGUAGE_KEY = 'dk-web-lang';

function savedTheme(): Theme | null {
  const saved = localStorage.getItem(THEME_KEY);
  return saved === 'light' || saved === 'dark' ? saved : null;
}

function savedLanguage(): Language | null {
  const saved = localStorage.getItem(LANGUAGE_KEY);
  return saved === 'en' || saved === 'ja' ? saved : null;
}

function saveTheme(theme: Theme): void {
  localStorage.setItem(THEME_KEY, theme);
}

function saveLanguage(language: Language): void {
  localStorage.setItem(LANGUAGE_KEY, language);
}

export type { Language, Theme };
export { saveLanguage, saveTheme, savedLanguage, savedTheme };

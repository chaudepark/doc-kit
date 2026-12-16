import { type Language, saveLanguage, savedLanguage } from './schemas/saved-settings.ts';
import { syncSourceLabel } from './site-demo.ts';
import { allMatching, pageRoot } from './site-dom.ts';
import { syncThemeLabel } from './site-theme.ts';

const languageButton = document.getElementById('lang-toggle');
const docsLink = document.getElementById('nav-docs-link');

function applyLanguage(language: Language): void {
  pageRoot.lang = language;
  saveLanguage(language);
  allMatching('[data-ja][data-en]').forEach(element => {
    element.textContent = element.getAttribute(`data-${language}`);
  });
  if (docsLink) docsLink.setAttribute('href', language === 'en' ? 'syntax.en.html' : 'syntax.html');
  if (languageButton) languageButton.textContent = language === 'ja' ? 'EN' : '日本語';
  syncThemeLabel();
  syncSourceLabel();
}

function restoreSavedLanguage(): void {
  const language = savedLanguage();
  if (language) {
    applyLanguage(language);
    return;
  }
  syncThemeLabel();
  syncSourceLabel();
}

function listenToLanguageButton(): void {
  languageButton?.addEventListener('click', () => {
    applyLanguage(pageRoot.lang === 'ja' ? 'en' : 'ja');
  });
}

export { listenToLanguageButton, restoreSavedLanguage };

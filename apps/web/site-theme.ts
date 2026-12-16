import { saveTheme, savedTheme } from './schemas/saved-settings.ts';
import { allMatching, isEnglish, onClick, pageRoot } from './site-dom.ts';

const THEME_BUTTONS = '[data-action="toggle-theme"]';

function themeButtonLabel(): string {
  const isLight = pageRoot.dataset['theme'] === 'light';
  if (isEnglish()) return isLight ? 'Dark' : 'Light';
  return isLight ? '暗' : '明';
}

function syncThemeLabel(): void {
  const label = themeButtonLabel();
  allMatching(THEME_BUTTONS).forEach(button => {
    button.textContent = label;
  });
}

function restoreSavedTheme(): void {
  const theme = savedTheme();
  if (theme) pageRoot.dataset['theme'] = theme;
}

function toggleTheme(): void {
  const next = pageRoot.dataset['theme'] === 'light' ? 'dark' : 'light';
  pageRoot.dataset['theme'] = next;
  saveTheme(next);
  syncThemeLabel();
}

const listenToThemeButtons = (): void => onClick(allMatching(THEME_BUTTONS), toggleTheme);

export { listenToThemeButtons, restoreSavedTheme, syncThemeLabel };

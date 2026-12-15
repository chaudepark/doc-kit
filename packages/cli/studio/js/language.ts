import { i18nParamsFrom } from './schemas/page.ts';
import { forgetStudioLanguage, saveStudioLanguage, savedStudioLanguage } from './schemas/settings.ts';
import { IS_TAURI, tauriInvoke } from './state.ts';

declare const i18nHasLanguage: typeof import('./i18n.ts').i18nHasLanguage;
declare const i18nLanguageFor: typeof import('./i18n.ts').i18nLanguageFor;
declare const i18nText: typeof import('./i18n.ts').i18nText;
declare const i18nCount: typeof import('./i18n.ts').i18nCount;
declare const i18nTemplate: typeof import('./i18n.ts').i18nTemplate;

type UiParams = Readonly<Record<string, unknown>>;
type I18nTarget = readonly [name: string, attribute: string | null];

const I18N_TARGETS: readonly I18nTarget[] = [['i18n', null], ['i18nTitle', 'title'], ['i18nLabel', 'aria-label'], ['i18nPlaceholder', 'placeholder']];
const I18N_SELECTOR = '[data-i18n],[data-i18n-title],[data-i18n-label],[data-i18n-placeholder]';

const studioLanguageChoiceFrom = (value: unknown): string => (typeof value === 'string' && i18nHasLanguage(value) ? value : '');

const savedStudioLanguageChoice = (): string => studioLanguageChoiceFrom(savedStudioLanguage());

function browserLanguageTags(): readonly string[] {
  if (typeof navigator === 'undefined' || !navigator) return [];
  return navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language];
}

const automaticStudioLanguage = (): string => i18nLanguageFor(browserLanguageTags());
const studioLanguageFor = (choice: string): string => choice || automaticStudioLanguage();

let studioLangChoice = savedStudioLanguageChoice();
let studioLang = studioLanguageFor(studioLangChoice);

const studioTextLookups = {
  ui: (key: string, params?: UiParams): string => i18nText(studioLang, `studio.${key}`, params),
};
const { ui } = studioTextLookups;
const uiCount = (key: string, count: number, params?: UiParams): string => i18nCount(studioLang, `studio.${key}`, count, params);
const studioTemplate = (name: string, lang: string = studioLang): string => i18nTemplate(lang, `template.${name}`);

function rememberStudioLanguageChoice(choice: string): void {
  if (choice) saveStudioLanguage(choice);
  else forgetStudioLanguage();
}

function chooseStudioLanguage(choice: unknown): void {
  studioLangChoice = studioLanguageChoiceFrom(choice);
  studioLang = studioLanguageFor(studioLangChoice);
  rememberStudioLanguageChoice(studioLangChoice);
}

function showUiText(element: HTMLElement, key: string, params?: UiParams): void {
  element.dataset['i18n'] = key;
  if (params) element.dataset['i18nParams'] = JSON.stringify(params);
  else delete element.dataset['i18nParams'];
  element.textContent = ui(key, params);
}

function showText(element: HTMLElement, text: string): void {
  delete element.dataset['i18n'];
  delete element.dataset['i18nParams'];
  element.textContent = text;
}

function translateElement(element: HTMLElement): void {
  const paramsText = element.dataset['i18nParams'];
  const params = paramsText ? i18nParamsFrom(paramsText) : undefined;
  for (const [name, attribute] of I18N_TARGETS) {
    const key = element.dataset[name];
    if (!key) continue;
    if (attribute) element.setAttribute(attribute, ui(key, params));
    else element.textContent = ui(key, params);
  }
}

function translateStudioPage(): void {
  document.documentElement.lang = studioLang;
  document.querySelectorAll<HTMLElement>(I18N_SELECTOR).forEach(translateElement);
}

function tellDesktopTheStudioLanguage(): void {
  if (!IS_TAURI) return;
  try {
    Promise.resolve(tauriInvoke('set_language', { lang: studioLang })).catch(() => {});
  } catch {}
}

export { I18N_SELECTOR, I18N_TARGETS, automaticStudioLanguage, browserLanguageTags, chooseStudioLanguage, rememberStudioLanguageChoice, savedStudioLanguageChoice, showText, showUiText, studioLang, studioLangChoice, studioLanguageChoiceFrom, studioLanguageFor, studioTemplate, tellDesktopTheStudioLanguage, translateElement, translateStudioPage, ui, uiCount };

const I18N_TARGETS = [['i18n', null], ['i18nTitle', 'title'], ['i18nLabel', 'aria-label'], ['i18nPlaceholder', 'placeholder']];
const I18N_SELECTOR = '[data-i18n],[data-i18n-title],[data-i18n-label],[data-i18n-placeholder]';

const studioLanguageChoiceFrom = value => (i18nHasLanguage(value) ? value : '');

function savedStudioLanguageChoice() {
  try { return studioLanguageChoiceFrom(localStorage.getItem('dk-studio-lang')); } catch (_) { return ''; }
}

function browserLanguageTags() {
  if (typeof navigator === 'undefined' || !navigator) return [];
  return navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language];
}

const automaticStudioLanguage = () => i18nLanguageFor(browserLanguageTags());
const studioLanguageFor = choice => choice || automaticStudioLanguage();

let studioLangChoice = savedStudioLanguageChoice();
let studioLang = studioLanguageFor(studioLangChoice);

const ui = (key, params) => i18nText(studioLang, `studio.${key}`, params);
const uiCount = (key, count, params) => i18nCount(studioLang, `studio.${key}`, count, params);
const studioTemplate = (name, lang = studioLang) => i18nTemplate(lang, `template.${name}`);

function rememberStudioLanguageChoice(choice) {
  try {
    if (choice) localStorage.setItem('dk-studio-lang', choice);
    else localStorage.removeItem('dk-studio-lang');
  } catch (_) {}
}

function chooseStudioLanguage(choice) {
  studioLangChoice = studioLanguageChoiceFrom(choice);
  studioLang = studioLanguageFor(studioLangChoice);
  rememberStudioLanguageChoice(studioLangChoice);
}

function showUiText(el, key, params) {
  el.dataset.i18n = key;
  if (params) el.dataset.i18nParams = JSON.stringify(params);
  else delete el.dataset.i18nParams;
  el.textContent = ui(key, params);
}

function showText(el, text) {
  delete el.dataset.i18n;
  delete el.dataset.i18nParams;
  el.textContent = text;
}

function translateElement(el) {
  const params = el.dataset.i18nParams ? JSON.parse(el.dataset.i18nParams) : undefined;
  for (const [name, attribute] of I18N_TARGETS) {
    const key = el.dataset[name];
    if (!key) continue;
    if (attribute) el.setAttribute(attribute, ui(key, params));
    else el.textContent = ui(key, params);
  }
}

function translateStudioPage() {
  document.documentElement.lang = studioLang;
  document.querySelectorAll(I18N_SELECTOR).forEach(translateElement);
}

function tellDesktopTheStudioLanguage() {
  if (!IS_TAURI) return;
  try {
    Promise.resolve(tauriInvoke('set_language', { lang: studioLang })).catch(() => {});
  } catch (_) {}
}

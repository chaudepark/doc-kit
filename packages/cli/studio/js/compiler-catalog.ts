import { I18N_BASE_LANGUAGE, i18nHasLanguage, i18nLanguages, i18nTemplate, i18nText } from './i18n.ts';

type CatalogParams = Readonly<Record<string, unknown>>;

const _catalogString = (value: unknown): string => (typeof value === 'string' ? value : String(value));
const _CATALOG_BASE_LANGUAGE: string = _catalogString(I18N_BASE_LANGUAGE);

function _catalogText(lang: string, key: string, params: CatalogParams = {}): string {
  const text: unknown = i18nText(lang, key, params);
  return _catalogString(text);
}

function _catalogTemplate(lang: string, key: string): string {
  const template: unknown = i18nTemplate(lang, key);
  return _catalogString(template);
}

function _catalogLanguages(): string[] {
  const languages: unknown = i18nLanguages();
  return Array.isArray(languages) ? languages.map(_catalogString) : [];
}

function _catalogHasLanguage(lang: string): boolean {
  const known: unknown = i18nHasLanguage(lang);
  return known === true;
}

const _languageOf = (japanese: boolean): string => (japanese ? 'ja' : 'en');

const newDocumentTemplate = (lang: string): string => _catalogTemplate(lang, 'template.newDocument');

export { _CATALOG_BASE_LANGUAGE, _catalogHasLanguage, _catalogLanguages, _catalogText, _languageOf, newDocumentTemplate, type CatalogParams };

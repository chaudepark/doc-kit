import { I18N_CATALOGS } from '../../cli/catalogs.ts';

type I18nParams = Readonly<Record<string, unknown>>;

const I18N_BASE_LANGUAGE = 'en';
const I18N_PLACEHOLDER = /\{(\w+)\}/g;

function i18nCatalogTable(): object {
  const catalogs: unknown = I18N_CATALOGS;
  return typeof catalogs === 'object' && catalogs !== null ? catalogs : {};
}

const i18nLanguages = (): string[] => Object.keys(i18nCatalogTable()).sort();
const i18nHasLanguage = (lang: unknown): boolean => typeof lang === 'string' && Object.hasOwn(i18nCatalogTable(), lang);

function i18nCatalogNamed(tag: unknown): string | null {
  const wanted = String(tag || '').replace(/[.@].*$/, '').replace(/[_]/g, '-').toLowerCase();
  const primary = wanted.split('-')[0];
  return i18nLanguages().find(lang => lang.toLowerCase() === wanted) || i18nLanguages().find(lang => lang.toLowerCase() === primary) || null;
}

function i18nLanguageFor(tags: Iterable<unknown> | null | undefined): string {
  for (const tag of tags || []) {
    const lang = i18nCatalogNamed(tag);
    if (lang) return lang;
  }
  return I18N_BASE_LANGUAGE;
}

function i18nCatalog(lang: unknown): unknown {
  return typeof lang === 'string' && i18nHasLanguage(lang) ? Reflect.get(i18nCatalogTable(), lang) : {};
}

function i18nBaseText(key: string): unknown {
  const base: unknown = Reflect.get(i18nCatalogTable(), I18N_BASE_LANGUAGE);
  return typeof base === 'object' && base !== null ? Reflect.get(base, key) : undefined;
}

function i18nTemplate(lang: unknown, key: string): string {
  const catalog = i18nCatalog(lang);
  const own = typeof catalog === 'object' && catalog !== null && Object.hasOwn(catalog, key);
  const template: unknown = own ? Reflect.get(catalog, key) : i18nBaseText(key);
  if (typeof template !== 'string') throw new RangeError(key);
  return template;
}

const i18nFill = (template: string, params: I18nParams): string =>
  template.replace(I18N_PLACEHOLDER, (whole: string, name: string) => (Object.hasOwn(params, name) ? String(params[name]) : whole));

const i18nText = (lang: unknown, key: string, params: I18nParams = {}): string => i18nFill(i18nTemplate(lang, key), params);

type I18nCounted = { readonly count: number; readonly params?: I18nParams | undefined };

const i18nCount = (lang: unknown, key: string, { count, params = {} }: I18nCounted): string =>
  i18nText(lang, `${key}.${count === 1 ? 'one' : 'other'}`, { count, ...params });

export { I18N_BASE_LANGUAGE, i18nCount, i18nFill, i18nHasLanguage, i18nLanguageFor, i18nLanguages, i18nTemplate, i18nText };

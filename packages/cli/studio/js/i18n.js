import { I18N_CATALOGS } from '../../cli/catalogs.js';

const I18N_BASE_LANGUAGE = 'en';
const I18N_PLACEHOLDER = /\{(\w+)\}/g;

const i18nLanguages = () => Object.keys(I18N_CATALOGS).sort();
const i18nHasLanguage = lang => typeof lang === 'string' && Object.hasOwn(I18N_CATALOGS, lang);

function i18nCatalogNamed(tag) {
  const wanted = String(tag || '').replace(/[.@].*$/, '').replace(/_/g, '-').toLowerCase();
  const primary = wanted.split('-')[0];
  return i18nLanguages().find(lang => lang.toLowerCase() === wanted) || i18nLanguages().find(lang => lang.toLowerCase() === primary) || null;
}

function i18nLanguageFor(tags) {
  for (const tag of tags || []) {
    const lang = i18nCatalogNamed(tag);
    if (lang) return lang;
  }
  return I18N_BASE_LANGUAGE;
}

function i18nTemplate(lang, key) {
  const catalog = i18nHasLanguage(lang) ? I18N_CATALOGS[lang] : {};
  const template = Object.hasOwn(catalog, key) ? catalog[key] : I18N_CATALOGS[I18N_BASE_LANGUAGE][key];
  if (typeof template !== 'string') throw new RangeError(key);
  return template;
}

const i18nFill = (template, params) => template.replace(I18N_PLACEHOLDER, (whole, name) => (Object.hasOwn(params, name) ? String(params[name]) : whole));

const i18nText = (lang, key, params = {}) => i18nFill(i18nTemplate(lang, key), params);

const i18nCount = (lang, key, count, params = {}) => i18nText(lang, `${key}.${count === 1 ? 'one' : 'other'}`, { count, ...params });

export { I18N_BASE_LANGUAGE, i18nCount, i18nFill, i18nHasLanguage, i18nLanguageFor, i18nLanguages, i18nTemplate, i18nText };

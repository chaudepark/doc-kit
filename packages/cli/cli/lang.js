import { i18nCount, i18nLanguageFor, i18nText } from '../studio/js/i18n.js';

const LOCALE_VARIABLES_IN_GETTEXT_ORDER = ['LANGUAGE', 'LC_ALL', 'LC_MESSAGES', 'LANG'];

export const isInteractive = () => !('CI' in process.env) && Boolean(process.stdin.isTTY && process.stdout.isTTY);

export const writesToAPerson = () => !('CI' in process.env) && Boolean(process.stdout.isTTY);

export const usesColour = stream => Boolean(stream.isTTY) && !('NO_COLOR' in process.env);

export function localeTagsFromEnv(env = process.env) {
  return LOCALE_VARIABLES_IN_GETTEXT_ORDER.flatMap(name => (env[name] ? env[name].split(':') : [])).filter(Boolean);
}

export const uiLang = (env = process.env) => i18nLanguageFor(localeTagsFromEnv(env));

export const cliLang = () => (writesToAPerson() ? uiLang() : 'en');

export const cliText = (key, params) => i18nText(cliLang(), key, params);

export const cliCount = (key, count, params) => i18nCount(cliLang(), key, count, params);

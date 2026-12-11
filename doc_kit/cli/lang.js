import { i18nCount, i18nLanguageFor, i18nText } from '../studio/js/i18n.js';

const LOCALE_VARIABLES_BY_PRIORITY = ['LC_ALL', 'LC_MESSAGES', 'LANG'];

export const isInteractive = () => !('CI' in process.env) && Boolean(process.stdin.isTTY && process.stdout.isTTY);

export const writesToAPerson = () => !('CI' in process.env) && Boolean(process.stdout.isTTY);

export const usesColour = stream => Boolean(stream.isTTY) && !('NO_COLOR' in process.env);

export function uiLang(env = process.env) {
  const key = LOCALE_VARIABLES_BY_PRIORITY.find(name => env[name]);
  return i18nLanguageFor(key ? [env[key]] : []);
}

export const cliLang = () => (writesToAPerson() ? uiLang() : 'en');

export const cliText = (key, params) => i18nText(cliLang(), key, params);

export const cliCount = (key, count, params) => i18nCount(cliLang(), key, count, params);

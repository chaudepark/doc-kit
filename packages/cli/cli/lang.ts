import { i18nCount, i18nLanguageFor, i18nText } from '../studio/js/i18n.ts';
import { type Environment, environmentVariables, isEnvironmentVariableSet } from './schemas/environment.ts';

export type TextParams = Readonly<Record<string, string | number>>;

const LOCALE_VARIABLES_IN_GETTEXT_ORDER = ['LANGUAGE', 'LC_ALL', 'LC_MESSAGES', 'LANG'] as const;

export const isInteractive = (): boolean => !isEnvironmentVariableSet('CI') && Boolean(process.stdin.isTTY && process.stdout.isTTY);

export const writesToAPerson = (): boolean => !isEnvironmentVariableSet('CI') && Boolean(process.stdout.isTTY);

export const usesColour = (stream: { readonly isTTY?: boolean | undefined }): boolean => Boolean(stream.isTTY) && !isEnvironmentVariableSet('NO_COLOR');

const localeTags = (value: string | undefined): string[] => (value ? value.split(':') : []);

export function localeTagsFromEnv(env: Environment = environmentVariables()): string[] {
  return LOCALE_VARIABLES_IN_GETTEXT_ORDER.flatMap(name => localeTags(env[name])).filter(Boolean);
}

const textOf = (text: unknown): string => String(text);

export const uiLang = (env: Environment = environmentVariables()): string => textOf(i18nLanguageFor(localeTagsFromEnv(env)));

export const cliLang = (): string => (writesToAPerson() ? uiLang() : 'en');

export const textIn = (lang: string, key: string, params?: TextParams): string => textOf(i18nText(lang, key, params));

export type CountParams = TextParams & { readonly count: number };

export const countIn = (lang: string, key: string, params: CountParams): string => textOf(i18nCount(lang, key, { count: params.count, params }));

export const cliText = (key: string, params?: TextParams): string => textIn(cliLang(), key, params);

export const cliCount = (key: string, count: number, params?: TextParams): string => countIn(cliLang(), key, { count, ...params });

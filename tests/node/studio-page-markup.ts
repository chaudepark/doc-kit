import fs from 'node:fs';
import { REPO } from './run.ts';

export interface TranslatedElement {
  readonly tag: string;
  readonly id: string;
  readonly dataset: Readonly<Record<string, string>>;
}

export const STUDIO_PAGE = `${REPO}/packages/cli/studio/index.html`;

const ATTRIBUTE = /([\w:-]+)(?:\s*=\s*"([^"]*)")?/g;
export const START_TAG = /<([a-z][\w-]*)\b([^>]*?)\/?>/g;
const SCRIPT_OR_STYLE_ELEMENT = /<(script|style)\b[^>]*>[\s\S]*?<\/\1>/g;
export const studioPageMarkup = (): string => fs.readFileSync(STUDIO_PAGE, 'utf-8').replace(SCRIPT_OR_STYLE_ELEMENT, '');
export const attributesOf = (text: string): Record<string, string> => Object.fromEntries([...text.matchAll(ATTRIBUTE)].map(([, name = '', value]) => [name.toLowerCase(), value ?? '']));
const datasetName = (name: string): string => name.slice('data-'.length).replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());

export function translatedPageElements(): TranslatedElement[] {
  return [...studioPageMarkup().matchAll(START_TAG)]
    .map(([, tag = '', rest = '']) => ({ tag, attrs: attributesOf(rest) }))
    .filter(({ attrs }) => Object.keys(attrs).some(name => name.startsWith('data-i18n')))
    .map(({ tag, attrs }) => ({
      tag,
      id: attrs['id'] || '',
      dataset: Object.fromEntries(Object.entries(attrs).filter(([name]) => name.startsWith('data-i18n')).map(([name, value]) => [datasetName(name), value])),
    }));
}

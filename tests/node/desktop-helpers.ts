import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readCatalogs, type Catalog } from './schemas/desktop.ts';

export const REPO = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
export const SRC_TAURI = 'apps/desktop/src-tauri';
export const TAURI_SOURCES = `${SRC_TAURI}/src`;
export const STUDIO_JS = 'packages/cli/studio/js';
export const CORE_SOURCES = 'crates/dockit-core/src';

export const repoPath = (rel: string): string => `${REPO}/${rel}`;

export const readRepoText = (rel: string): string => readFileSync(repoPath(rel), 'utf-8');

export const listRepoFiles = (dir: string, pattern: RegExp): string[] =>
  readdirSync(repoPath(dir))
    .filter(name => pattern.test(name))
    .sort()
    .map(name => `${dir}/${name}`);

export const listRepoFilesDeep = (dir: string, pattern: RegExp): string[] =>
  readdirSync(repoPath(dir), { recursive: true, encoding: 'utf-8' })
    .filter(name => pattern.test(name))
    .sort()
    .map(name => `${dir}/${name}`);

export const rustSources = (dir: string): string[] => listRepoFiles(dir, /\.rs$/);

export const joinedRustSources = (dir: string, separator: string): string => rustSources(dir).map(readRepoText).join(separator);

export const i18nCatalogs = (): ReadonlyMap<string, Catalog> => readCatalogs(repoPath('packages/cli/i18n'));

export function catalogOf(lang: string): Catalog {
  const catalog = i18nCatalogs().get(lang);
  assert.ok(catalog, `packages/cli/i18n/${lang}.json is missing`);
  return catalog;
}

export function indexOrFail(text: string, needle: string, from = 0): number {
  const found = text.indexOf(needle, from);
  assert.notEqual(found, -1, `missing ${JSON.stringify(needle)}`);
  return found;
}

export function matchOrFail(text: string, pattern: RegExp, message: string): RegExpExecArray {
  const found = pattern.exec(text);
  assert.ok(found, message);
  return found;
}

export const countOf = (text: string, needle: string): number => text.split(needle).length - 1;

export const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const withoutWhitespace = (text: string): string => text.replace(/\s+/g, '');

export const collapsedWhitespace = (text: string): string => text.replace(/\s+/g, ' ');

export function assertInOrder(body: string, steps: readonly string[], message?: string): void {
  const found = steps.map(step => body.indexOf(step));
  assert.ok(!found.includes(-1), JSON.stringify(Object.fromEntries(steps.map((step, position) => [step, found[position]]))));
  assert.deepEqual(found, [...found].sort((left, right) => left - right), message);
}

export const sorted = (values: Iterable<string>): string[] => [...values].sort();

#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { STUDIO_SCRIPTS_FILE, classicScriptSource, studioJsModules } from '../packages/cli/cli/studio-scripts.ts';
import { withCompiledSources } from './build-package.ts';
import { REPO } from './repository.ts';

export interface Minified {
  readonly code: string;
  readonly errors: readonly { readonly message: string }[];
}

export type Minify = (name: string, source: string) => Minified;

const PACKAGE_DIR = `${REPO}/packages/cli`;
export const PAGE_SCRIPT_DIR = `${PACKAGE_DIR}/src`;
export const PAGE_SCRIPT_ENTRY = 'enhance';
export const ENHANCE_SOURCE = `${PAGE_SCRIPT_DIR}/${PAGE_SCRIPT_ENTRY}.ts`;
export const ENHANCE_OUTPUT = `${PACKAGE_DIR}/assets/enhance.js`;
export const STUDIO_DIR = `${PACKAGE_DIR}/studio`;
export const READER_TEXT_PLACEHOLDER = '__READER_TEXT__';
const READER_TEXT_LITERAL = new RegExp(`(['"\`])${READER_TEXT_PLACEHOLDER}\\1`, 'g');
export const MINIFY_OPTIONS = { module: false, compress: { target: 'es2022' }, mangle: { toplevel: false } } as const;

const RAW_CONTROL_CHARACTER = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const escapedControl = (character: string): string => `\\u${(character.codePointAt(0) ?? 0).toString(16).padStart(4, '0')}`;

export function minifiedScript(name: string, source: string, minify: Minify): string {
  const { code, errors } = minify(name, source);
  if (errors.length > 0) throw new Error(`${name}: ${errors.map(error => error.message).join('; ')}`);
  return code.replace(/\n+$/, '').replace(RAW_CONTROL_CHARACTER, escapedControl);
}

const PAGE_MODULE_IMPORT = /^import \{[^}]*\} from '(\.\/[\w./-]+)\.[jt]s';$/gm;

function addPageModule(name: string, read: (name: string) => string, joined: Map<string, string>): void {
  if (joined.has(name)) return;
  const source = read(name);
  for (const [, imported = ''] of source.matchAll(PAGE_MODULE_IMPORT)) addPageModule(path.posix.join(path.posix.dirname(name), imported), read, joined);
  joined.set(name, source);
}

export function joinedScriptSource(entry: string, read: (name: string) => string): string {
  const joined = new Map<string, string>();
  addPageModule(entry, read, joined);
  return '(()=>{\n' + [...joined.values()].map(source => classicScriptSource(source)).join('\n') + '\n})();';
}

export const pageScriptSource = (read: (name: string) => string): string => joinedScriptSource(PAGE_SCRIPT_ENTRY, read);

export function minifiedEnhanceJs(source: string, minify: Minify): string {
  const code = minifiedScript('enhance.js', classicScriptSource(source), minify);
  const keepsOneLiteral = code.split(READER_TEXT_PLACEHOLDER).length === 2 && code.match(READER_TEXT_LITERAL)?.length === 1;
  if (!keepsOneLiteral) throw new Error(`enhance.js: the minified script must keep ${READER_TEXT_PLACEHOLDER} exactly once, as a whole string literal`);
  return code;
}

export function minifiedStudioScripts(studioDir: string, minify: Minify): Record<string, string> {
  const minifiedModule = (name: string): [string, string] => [name, minifiedScript(name, classicScriptSource(fs.readFileSync(`${studioDir}/js/${name}`, 'utf-8')), minify)];
  return Object.fromEntries(studioJsModules(studioDir).map(minifiedModule));
}

const kilobytes = (text: string): string => `${(Buffer.byteLength(text, 'utf-8') / 1024).toFixed(1)} KB`;

function write(file: string, text: string, from: string): void {
  fs.writeFileSync(file, text);
  console.log(`minified ${from} -> ${file} (${kilobytes(text)})`);
}

function minifyCompiled(compiledDir: string, minify: Minify): void {
  fs.copyFileSync(`${STUDIO_DIR}/js/manifest.json`, `${compiledDir}/studio/js/manifest.json`);
  const compiledPageModule = (name: string): string => fs.readFileSync(`${compiledDir}/src/${name}.js`, 'utf-8');
  write(ENHANCE_OUTPUT, minifiedEnhanceJs(pageScriptSource(compiledPageModule), minify) + '\n', ENHANCE_SOURCE);
  write(`${STUDIO_DIR}/${STUDIO_SCRIPTS_FILE}`, JSON.stringify(minifiedStudioScripts(`${compiledDir}/studio`, minify)) + '\n', `${STUDIO_DIR}/js`);
}

export async function main(): Promise<number> {
  const { minifySync } = await import('rolldown/utils');
  const minify: Minify = (name, source) => minifySync(name, source, MINIFY_OPTIONS);
  withCompiledSources(compiledDir => minifyCompiled(compiledDir, minify));
  return 0;
}

if (import.meta.main) process.exitCode = await main();

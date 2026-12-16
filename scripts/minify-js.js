#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STUDIO_SCRIPTS_FILE, classicScriptSource, studioJsModules } from '../packages/cli/cli/studio-scripts.ts';
import { withCompiledSources } from './build-package.js';

const PACKAGE_DIR = fileURLToPath(new URL('../packages/cli', import.meta.url));
export const PAGE_SCRIPT_DIR = `${PACKAGE_DIR}/src`;
export const PAGE_SCRIPT_ENTRY = 'enhance';
export const ENHANCE_SOURCE = `${PAGE_SCRIPT_DIR}/${PAGE_SCRIPT_ENTRY}.ts`;
export const ENHANCE_OUTPUT = `${PACKAGE_DIR}/assets/enhance.js`;
export const STUDIO_DIR = `${PACKAGE_DIR}/studio`;
export const READER_TEXT_PLACEHOLDER = '__READER_TEXT__';
const READER_TEXT_LITERAL = new RegExp(`(['"\`])${READER_TEXT_PLACEHOLDER}\\1`, 'g');
export const MINIFY_OPTIONS = { module: false, compress: { target: 'es2022' }, mangle: { toplevel: false } };

const RAW_CONTROL_CHARACTER = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const escapedControl = character => `\\u${character.codePointAt(0).toString(16).padStart(4, '0')}`;

export function minifiedScript(name, source, minify) {
  const { code, errors } = minify(name, source);
  if (errors.length) throw new Error(`${name}: ${errors.map(error => error.message).join('; ')}`);
  return code.replace(/\n+$/, '').replace(RAW_CONTROL_CHARACTER, escapedControl);
}

const PAGE_MODULE_IMPORT = /^import \{[^}]*\} from '(\.\/[\w./-]+)\.[jt]s';$/gm;

function addPageModule(name, read, joined) {
  if (joined.has(name)) return;
  const source = read(name);
  for (const [, imported] of source.matchAll(PAGE_MODULE_IMPORT)) addPageModule(path.posix.join(path.posix.dirname(name), imported), read, joined);
  joined.set(name, source);
}

export function pageScriptSource(read) {
  const joined = new Map();
  addPageModule(PAGE_SCRIPT_ENTRY, read, joined);
  return '(()=>{\n' + [...joined.values()].map(classicScriptSource).join('\n') + '\n})();';
}

export function minifiedEnhanceJs(source, minify) {
  const code = minifiedScript('enhance.js', classicScriptSource(source), minify);
  const keepsOneLiteral = code.split(READER_TEXT_PLACEHOLDER).length === 2 && code.match(READER_TEXT_LITERAL)?.length === 1;
  if (!keepsOneLiteral) throw new Error(`enhance.js: the minified script must keep ${READER_TEXT_PLACEHOLDER} exactly once, as a whole string literal`);
  return code;
}

export function minifiedStudioScripts(studioDir, minify) {
  const minifiedModule = name => [name, minifiedScript(name, classicScriptSource(fs.readFileSync(`${studioDir}/js/${name}`, 'utf-8')), minify)];
  return Object.fromEntries(studioJsModules(studioDir).map(minifiedModule));
}

const kb = text => `${(Buffer.byteLength(text, 'utf-8') / 1024).toFixed(1)} KB`;

function write(file, text, from) {
  fs.writeFileSync(file, text);
  console.log(`minified ${from} -> ${file} (${kb(text)})`);
}

function minifyCompiled(compiledDir, minify) {
  fs.copyFileSync(`${STUDIO_DIR}/js/manifest.json`, `${compiledDir}/studio/js/manifest.json`);
  const compiledPageModule = name => fs.readFileSync(`${compiledDir}/src/${name}.js`, 'utf-8');
  write(ENHANCE_OUTPUT, minifiedEnhanceJs(pageScriptSource(compiledPageModule), minify) + '\n', ENHANCE_SOURCE);
  write(`${STUDIO_DIR}/${STUDIO_SCRIPTS_FILE}`, JSON.stringify(minifiedStudioScripts(`${compiledDir}/studio`, minify)) + '\n', `${STUDIO_DIR}/js`);
}

export async function main() {
  const { minifySync } = await import('rolldown/utils');
  const minify = (name, source) => minifySync(name, source, MINIFY_OPTIONS);
  withCompiledSources(compiledDir => minifyCompiled(compiledDir, minify));
  return 0;
}

if (import.meta.main) process.exitCode = await main();

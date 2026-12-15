#!/usr/bin/env node
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { STUDIO_SCRIPTS_FILE, classicScriptSource, studioJsModules } from '../packages/cli/cli/studio-scripts.js';
import { withCompiledSources } from './build-package.js';

const PACKAGE_DIR = fileURLToPath(new URL('../packages/cli', import.meta.url));
export const ENHANCE_SOURCE = `${PACKAGE_DIR}/src/enhance.js`;
export const ENHANCE_OUTPUT = `${PACKAGE_DIR}/assets/enhance.js`;
export const STUDIO_DIR = `${PACKAGE_DIR}/studio`;
export const READER_TEXT_PLACEHOLDER = '__READER_TEXT__';
export const MINIFY_OPTIONS = { module: false, compress: { target: 'es2022' }, mangle: { toplevel: false } };

export function minifiedScript(name, source, minify) {
  const { code, errors } = minify(name, source);
  if (errors.length) throw new Error(`${name}: ${errors.map(error => error.message).join('; ')}`);
  return code.replace(/\n+$/, '');
}

export function minifiedEnhanceJs(source, minify) {
  const code = minifiedScript('enhance.js', classicScriptSource(source), minify);
  if (code.split(READER_TEXT_PLACEHOLDER).length !== 2) throw new Error(`enhance.js: the minified script must keep ${READER_TEXT_PLACEHOLDER} exactly once`);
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
  write(ENHANCE_OUTPUT, minifiedEnhanceJs(fs.readFileSync(`${compiledDir}/src/enhance.js`, 'utf-8'), minify) + '\n', ENHANCE_SOURCE);
  write(`${STUDIO_DIR}/${STUDIO_SCRIPTS_FILE}`, JSON.stringify(minifiedStudioScripts(`${compiledDir}/studio`, minify)) + '\n', `${STUDIO_DIR}/js`);
}

export async function main() {
  const { minifySync } = await import('oxc-minify');
  const minify = (name, source) => minifySync(name, source, MINIFY_OPTIONS);
  withCompiledSources(compiledDir => minifyCompiled(compiledDir, minify));
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();

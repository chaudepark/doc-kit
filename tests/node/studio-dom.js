import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { STUDIO_SCRIPTS_FILE, classicScriptSource } from '../../packages/cli/cli/studio-scripts.ts';
import { catalogsDeclaration } from '../../packages/cli/cli/studio.js';
import { REPO, temporaryDirectory } from './run.js';

export const STUDIO_JS_DIR = `${REPO}/packages/cli/studio/js`;
export const STUDIO_COMPILER_JS = `${STUDIO_JS_DIR}/compiler.js`;

export const studioModuleName = file => path.relative(STUDIO_JS_DIR, path.resolve(STUDIO_JS_DIR, file)).replace(/\.ts$/, '.js');
export const isStudioModuleSource = name => /\.[jt]s$/.test(name);

export function studioSourceFile(name) {
  const typescript = `${STUDIO_JS_DIR}/${name.replace(/\.js$/, '.ts')}`;
  return fs.existsSync(typescript) ? typescript : `${STUDIO_JS_DIR}/${name}`;
}

export function studioModuleJs(name) {
  const file = studioSourceFile(name);
  const source = fs.readFileSync(file, 'utf-8');
  return classicScriptSource(file.endsWith('.ts') ? stripTypeScriptTypes(source) : source);
}

export const STUDIO_JS_PREAMBLE = String.raw`const KIT_CSS = ''; const KIT_JS = '';
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const visW = s => [...s.replace(/<[^>]+>|[\x60*~\[\]]/g, '')].reduce((a, c) => a + (c > '\u2e7f' ? 2 : 1), 0);
`;

export const STUDIO_SCRIPTS_SHIPPED = `${REPO}/packages/cli/studio/${STUDIO_SCRIPTS_FILE}`;
const SHIPPED_STUDIO_SCRIPTS = JSON.parse(fs.readFileSync(STUDIO_SCRIPTS_SHIPPED, 'utf-8'));

export function shippedStudioScript(name) {
  assert.equal(typeof SHIPPED_STUDIO_SCRIPTS[name], 'string', `${name} is not in packages/cli/studio/${STUDIO_SCRIPTS_FILE}: run make build`);
  return SHIPPED_STUDIO_SCRIPTS[name] + ';\n';
}

const IMPORTS_THE_SHARED_CATALOG_LOOKUP = /^import \{[^}]*\} from '\.\/i18n\.[jt]s';$/m;
const IMPORTED_SCHEMA_MODULE = /^import \{[^}]*\} from '\.\/(schemas\/[\w-]+)\.[jt]s';$/gm;
export const STUDIO_I18N_PRELUDE = catalogsDeclaration() + shippedStudioScript('i18n.js');

const studioModuleParts = name => studioJsModulesInTheLoadOrderDockitBundlesWith().filter(part => part.startsWith(`${name.replace(/\.js$/, '')}-`));
const studioModuleWithItsParts = file => [...studioModuleParts(studioModuleName(file)), studioModuleName(file)];
const studioModuleSources = modules => modules.map(module => fs.readFileSync(studioSourceFile(module), 'utf-8'));
const importsTheSharedCatalogLookup = sources => sources.some(source => IMPORTS_THE_SHARED_CATALOG_LOOKUP.test(source));

export function studioScript(file, filesLoadedBefore = []) {
  const modules = studioModuleWithItsParts(file);
  const sources = studioModuleSources(modules);
  const i18nLoadedBefore = importsTheSharedCatalogLookup(studioModuleSources(filesLoadedBefore.flatMap(studioModuleWithItsParts)));
  const schemas = [...new Set(sources.flatMap(source => [...source.matchAll(IMPORTED_SCHEMA_MODULE)].map(([, schema]) => `${schema}.js`)))].map(shippedStudioScript).join('');
  return (importsTheSharedCatalogLookup(sources) && !i18nLoadedBefore ? STUDIO_I18N_PRELUDE : '') + schemas + modules.map(shippedStudioScript).join('');
}

export const studioScripts = files => files.map((file, index) => studioScript(file, files.slice(0, index))).join('\n');

export const studioLanguageScriptAfterTheCompilerFollowing = languages =>
  `Object.defineProperty(globalThis, 'navigator', { value: { languages: ${JSON.stringify(languages)}, language: ${JSON.stringify(languages[0])}, platform: '', userAgent: '' }, configurable: true, writable: true });\n`
  + studioScript(`${STUDIO_JS_DIR}/language.js`, [STUDIO_COMPILER_JS]);

export const studioJsModulesInTheLoadOrderDockitBundlesWith = () => JSON.parse(fs.readFileSync(`${STUDIO_JS_DIR}/manifest.json`, 'utf-8')).modules;

export function shippedStudioJsInManifestOrder(leavingOutModulesTheHarnessStubs = []) {
  const loadOrder = studioJsModulesInTheLoadOrderDockitBundlesWith();
  const unknown = leavingOutModulesTheHarnessStubs.filter(name => !loadOrder.includes(name)).sort();
  assert.deepEqual(unknown, [], `not in studio/js/manifest.json: ${JSON.stringify(unknown)}`);
  return catalogsDeclaration() + loadOrder
    .filter(name => !leavingOutModulesTheHarnessStubs.includes(name))
    .map(shippedStudioScript)
    .join('');
}

export const STUDIO_MODULES_THE_NODE_DOM_STUB_REPLACES = ['preview.js', 'resizer.js'];
export const STUDIO_NODE_DOM_STUB_DESKTOP_WHEN_STUB_TAURI_IS_DEFINED_TRUE = String.raw`const __TAURI_INTERNALS__ = (typeof STUB_TAURI !== 'undefined' && STUB_TAURI) ? { invoke: async () => null } : undefined;
const assert = require('assert');
function makeEl(id = '') {
  const classes = new Set();
  const attrs = {};
  const listeners = new Map();
  return {
    id, value: '', textContent: '', innerHTML: '', title: '', disabled: false, hidden: false,
    selectionStart: 0, selectionEnd: 0, dataset: {},
    style: { setProperty() {} },
    classList: {
      add(c) { classes.add(c); },
      remove(c) { classes.delete(c); },
      toggle(c, v) { if (v === undefined) { if (classes.has(c)) { classes.delete(c); return false; } classes.add(c); return true; } if (v) classes.add(c); else classes.delete(c); return Boolean(v); },
      contains(c) { return classes.has(c); },
    },
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return attrs[k] ?? null; },
    removeAttribute(k) { delete attrs[k]; },
    hasAttribute(k) { return k in attrs; },
    addEventListener(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
    dispatch(ev, evt) { for (const fn of (listeners.get(ev) || [])) fn(evt); },
    setRangeText(rep, s, e) {
      this.value = this.value.slice(0, s) + rep + this.value.slice(e);
      this.selectionStart = this.selectionEnd = s + rep.length;
    },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    appendChild() {},
    focus() {},
    select() {},
    click() {},
  };
}
const els = new Map();
const getEl = id => { if (!els.has(id)) els.set(id, makeEl(id)); return els.get(id); };
const docListeners = new Map();
global.window = {
  __TAURI_INTERNALS__: __TAURI_INTERNALS__,
  addEventListener() {},
  confirm: () => true,
};
global.location = { protocol: 'file:' };
global.document = {
  title: '',
  activeElement: null,
  documentElement: makeEl('html'),
  getElementById: getEl,
  getElementsByTagName: () => ({ namedItem: getEl }),
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement: tag => makeEl(tag),
  addEventListener(ev, fn) { if (!docListeners.has(ev)) docListeners.set(ev, []); docListeners.get(ev).push(fn); },
  dispatch(ev, evt) { for (const fn of (docListeners.get(ev) || [])) fn(evt); },
};
const storedForTheStub = new Map(Object.entries(typeof STUB_STORAGE !== 'undefined' ? STUB_STORAGE : {}));
global.localStorage = {
  getItem: k => (storedForTheStub.has(k) ? storedForTheStub.get(k) : null),
  setItem(k, v) { storedForTheStub.set(k, String(v)); },
  removeItem(k) { storedForTheStub.delete(k); },
};
const browserLanguagesForTheStub = typeof STUB_LANGUAGES !== 'undefined' ? STUB_LANGUAGES : ['en-US'];
Object.defineProperty(globalThis, 'navigator', { value: { languages: browserLanguagesForTheStub, language: browserLanguagesForTheStub[0], platform: '', userAgent: '' }, configurable: true, writable: true });
function render() {}
function updateCursorStats() {}
function toggleSyncScroll() {}
`;

const STUDIO_BOOT_MARKERS = ['startStudio', 'get_initial_target', 'studioReady', 'dk-studio-draft', 'dk-last-folder'];
const CONTINUATION_OR_COMMENT_PREFIXES = ['}', ')', ']', '//'];

const startsATopLevelStatement = line =>
  line.trim() !== '' && !/^\s/.test(line) && !CONTINUATION_OR_COMMENT_PREFIXES.some(prefix => line.startsWith(prefix));

const linesKeepingEnds = text => text.match(/[^\n]*\n|[^\n]+$/g) || [];

export function studioBootSource(appSrc) {
  const bootStatementOffsets = [];
  let currentStatementOffset = 0;
  let lineOffset = 0;
  for (const line of linesKeepingEnds(appSrc)) {
    if (startsATopLevelStatement(line)) currentStatementOffset = lineOffset;
    if (STUDIO_BOOT_MARKERS.some(marker => line.includes(marker))) bootStatementOffsets.push(currentStatementOffset);
    lineOffset += line.length;
  }
  assert.ok(bootStatementOffsets.length, `none of ${JSON.stringify(STUDIO_BOOT_MARKERS)} found in studio/js/app.js`);
  return appSrc.slice(Math.min(...bootStatementOffsets));
}

export function runNodeScript(script, fileName) {
  const file = `${temporaryDirectory('dockit-studio-runtime-')}/${fileName}`;
  fs.writeFileSync(file, script);
  const result = spawnSync(process.execPath, [file], { encoding: 'utf-8', timeout: 30000 });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

export function runStudioCompilerThenOutput(epilogueJs, resultVariable) {
  const script = STUDIO_JS_PREAMBLE + studioScript(STUDIO_COMPILER_JS) + epilogueJs + `process.stdout.write(${resultVariable});\n`;
  return runNodeScript(script, 'run_compiler.cjs');
}

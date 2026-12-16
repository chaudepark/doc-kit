import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import { Window } from 'happy-dom';
import { afterAll, beforeAll, vi } from 'vitest';
import { classicScriptSource } from '../../packages/cli/cli/studio-scripts.ts';
import { buildPlaygroundHtml } from '../../packages/cli/cli/playground.ts';
import { REPO } from './run.js';

export const STUDIO_JS_DIR = `${REPO}/packages/cli/studio/js`;

export const studioModuleName = file => path.relative(STUDIO_JS_DIR, path.resolve(STUDIO_JS_DIR, file)).replace(/\.ts$/, '.js');
export const isStudioModuleSource = name => /\.[jt]s$/.test(name);

function studioSourceFile(name) {
  const typescript = `${STUDIO_JS_DIR}/${name.replace(/\.js$/, '.ts')}`;
  return fs.existsSync(typescript) ? typescript : `${STUDIO_JS_DIR}/${name}`;
}

export function studioModuleJs(name) {
  const file = studioSourceFile(name);
  const source = fs.readFileSync(file, 'utf-8');
  return classicScriptSource(file.endsWith('.ts') ? stripTypeScriptTypes(source) : source);
}

const BUNDLE_OPEN = '(()=>{';
const BUNDLE_CLOSE = '})();';
const SHIPPED_CATALOGS = /^const I18N_CATALOGS = .*;\n/;
const STUDIO_URL = 'file:///Users/me/studio.html';
const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';
const BROWSER_SETTINGS = {
  errorCapture: 'disabled',
  navigator: { userAgent: FIREFOX },
  enableIframePageLoading: true,
  navigation: { disableMainFrameNavigation: true, disableChildPageNavigation: true, disableFallbackToSetURL: true },
};

export function studioPage(token = '') {
  const html = buildPlaygroundHtml(token);
  const bundles = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].filter(([, script]) => script.startsWith(`${BUNDLE_OPEN}const I18N_CATALOGS = `));
  assert.equal(bundles.length, 1, 'the Studio page inlines one Studio bundle');
  const [[element, bundle]] = bundles;
  assert.ok(bundle.endsWith(BUNDLE_CLOSE), 'the Studio bundle is one IIFE');
  return { html, markup: html.replace(element, () => ''), bundle };
}

const bundleBodyInTheGlobalScope = bundle => bundle.slice(BUNDLE_OPEN.length, -BUNDLE_CLOSE.length);

function inputTypeOf(command, text) {
  if (command === 'delete') return 'deleteContentBackward';
  return text === '\n' ? 'insertLineBreak' : 'insertText';
}

function editFocusedField(window, command, text) {
  const field = window.document.activeElement;
  if (!['insertText', 'delete'].includes(command) || typeof field?.setSelectionRange !== 'function') return false;
  const init = { bubbles: true, inputType: inputTypeOf(command, text), data: command === 'delete' ? null : text };
  if (!field.dispatchEvent(new window.InputEvent('beforeinput', { ...init, cancelable: true }))) return true;
  const [start, end, inserted] = [field.selectionStart, field.selectionEnd, init.data ?? ''];
  field.value = field.value.slice(0, start) + inserted + field.value.slice(end);
  field.setSelectionRange(start + inserted.length, start + inserted.length);
  field.dispatchEvent(new window.InputEvent('input', init));
  return true;
}

const ADJACENT_INSERTS = { beforebegin: 'before', afterbegin: 'prepend', beforeend: 'append', afterend: 'after' };

function insertAdjacentHtmlInDocumentOrderAsBrowsersDo(window) {
  window.Element.prototype.insertAdjacentHTML = function insertAdjacentHTML(position, html) {
    const template = this.ownerDocument.createElement('template');
    template.innerHTML = html;
    this[ADJACENT_INSERTS[position.toLowerCase()]](template.content);
  };
}

const WINDOW_DEFAULTS = { url: STUDIO_URL, width: 1280, height: 800, languages: ['en-US'], storage: {} };

export function newWindow(options = {}) {
  const { url, width, height, languages, storage } = { ...WINDOW_DEFAULTS, ...options };
  const window = new Window({ url, width, height, console, settings: BROWSER_SETTINGS });
  Object.defineProperties(window.navigator, {
    languages: { value: Object.freeze([...languages]), configurable: true },
    language: { value: languages.at(0) ?? '', configurable: true },
  });
  for (const [key, value] of Object.entries(storage)) window.localStorage.setItem(key, value);
  window.document.execCommand = (command, _showUi, text = '') => editFocusedField(window, command, text);
  insertAdjacentHtmlInDocumentOrderAsBrowsersDo(window);
  return window;
}

async function untilStudioIsReady(document) {
  await vi.waitFor(() => assert.ok(document.documentElement.dataset.studioReady, 'Studio has not finished booting'), { timeout: 10_000, interval: 1 });
  assert.equal(document.documentElement.dataset.studioReady, '1', 'Studio failed to boot');
}

const STUDIO_DEFAULTS = { desktop: null, catalogs: null, host: {}, token: '', beforeBoot: () => {} };
const withCatalogs = (body, catalogs) => (catalogs ? body.replace(SHIPPED_CATALOGS, () => `const I18N_CATALOGS = ${JSON.stringify(catalogs)};\n`) : body);

async function openStudio(options = {}) {
  const { desktop, catalogs, host, token, beforeBoot } = { ...STUDIO_DEFAULTS, ...options };
  const window = newWindow(options);
  if (desktop) window.__TAURI_INTERNALS__ = { invoke: desktop };
  window.confirm = () => true;
  Object.assign(window, host);
  beforeBoot(window);
  const { markup, bundle } = studioPage(token);
  window.document.write(markup);
  vm.runInContext(withCatalogs(bundleBodyInTheGlobalScope(bundle), catalogs), window, { filename: 'studio.js' });
  await untilStudioIsReady(window.document);
  return studioInWindow(window);
}

function studioInWindow(window) {
  const { document } = window;
  return {
    window,
    document,
    binding: name => vm.runInContext(name, window),
    byId: id => document.getElementById(id),
    key(key, init = {}) {
      const event = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
      (document.activeElement ?? document.body).dispatchEvent(event);
      return event.defaultPrevented;
    },
    type(text) {
      document.getElementById('ed').focus();
      for (const character of text) document.execCommand('insertText', false, character);
    },
    click: element => element.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })),
    settle: async () => { for (let turn = 0; turn < 5; turn += 1) await new Promise(resolve => setTimeout(resolve, 0)); },
    close: () => window.happyDOM.close(),
  };
}

export async function withStudio(options, use) {
  const studio = await openStudio(options);
  try {
    return await use(studio);
  } finally {
    await studio.close();
  }
}

export function shippedStudioCompiler() {
  let studio = null;
  beforeAll(async () => { studio = await openStudio(); });
  afterAll(() => studio.close());
  const call = name => (...args) => structuredClone(studio.binding(name)(...args));
  return { compileMd: call('compileMd'), diagnoseMd: call('diagnoseMd'), splitFrontmatter: call('_splitFrontmatter'), studio: () => studio };
}

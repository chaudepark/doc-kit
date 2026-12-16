import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import { Window } from 'happy-dom';
import { afterAll, beforeAll, vi } from 'vitest';
import { classicScriptSource } from '../../packages/cli/cli/studio-scripts.ts';
import { buildPlaygroundHtml } from '../../packages/cli/cli/studio.js';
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
const BROWSER_SETTINGS = {
  errorCapture: 'disabled',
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

const WINDOW_DEFAULTS = { url: STUDIO_URL, width: 1280, height: 800, languages: ['en-US'], storage: {} };

export function newWindow(options = {}) {
  const { url, width, height, languages, storage } = { ...WINDOW_DEFAULTS, ...options };
  const window = new Window({ url, width, height, console, settings: BROWSER_SETTINGS });
  Object.defineProperties(window.navigator, {
    languages: { value: Object.freeze([...languages]), configurable: true },
    language: { value: languages.at(0) ?? '', configurable: true },
  });
  for (const [key, value] of Object.entries(storage)) window.localStorage.setItem(key, value);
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

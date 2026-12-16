import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { runInContext } from 'node:vm';
import { BrowserErrorCaptureEnum, type DocumentFragment, type Element, type HTMLElement, type HTMLInputElement, type HTMLTextAreaElement, type IKeyboardEventInit, Window } from 'happy-dom';
import { afterAll, beforeAll, vitest } from 'vitest';
import { classicScriptSource } from '../../packages/cli/cli/studio-scripts.ts';
import { buildPlaygroundHtml } from '../../packages/cli/cli/playground.ts';
import { REPO } from './run.ts';
import { type StudioCompiler, callable, contextValue, studioCompilerOf } from './schemas/studio-values.ts';

export type { StudioCompiler };

export interface StudioPage {
  readonly html: string;
  readonly markup: string;
  readonly bundle: string;
}

export interface WindowOptions {
  readonly url?: string;
  readonly width?: number;
  readonly height?: number;
  readonly languages?: readonly string[];
  readonly storage?: Readonly<Record<string, string>>;
}

export type DesktopInvoke = (command: string, args?: unknown) => unknown;

export interface StudioOptions extends WindowOptions {
  readonly desktop?: DesktopInvoke | null;
  readonly catalogs?: unknown;
  readonly host?: Readonly<Record<string, unknown>>;
  readonly token?: string;
  readonly beforeBoot?: (view: Window) => void;
}

export interface Studio {
  readonly view: Window;
  readonly document: Window['document'];
  readonly binding: (name: string) => unknown;
  readonly call: (name: string, ...args: readonly unknown[]) => unknown;
  readonly byId: (id: string) => HTMLElement;
  readonly key: (key: string, init?: IKeyboardEventInit) => boolean;
  readonly type: (text: string) => void;
  readonly click: (element: Element) => boolean;
  readonly settle: () => Promise<void>;
  readonly close: () => Promise<void>;
}

export const STUDIO_JS_DIR = `${REPO}/packages/cli/studio/js`;

export const studioModuleName = (file: string): string => path.relative(STUDIO_JS_DIR, path.resolve(STUDIO_JS_DIR, file)).replace(/\.ts$/, '.js');
export const isStudioModuleSource = (name: string): boolean => /\.[jt]s$/.test(name);

function studioSourceFile(name: string): string {
  const typescript = `${STUDIO_JS_DIR}/${name.replace(/\.js$/, '.ts')}`;
  return fs.existsSync(typescript) ? typescript : `${STUDIO_JS_DIR}/${name}`;
}

export function studioModuleJs(name: string): string {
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
  errorCapture: BrowserErrorCaptureEnum.disabled,
  navigator: { userAgent: FIREFOX },
  enableIframePageLoading: true,
  navigation: { disableMainFrameNavigation: true, disableChildPageNavigation: true, disableFallbackToSetURL: true },
} as const;

export function studioPage(token = ''): StudioPage {
  const html = buildPlaygroundHtml(token);
  const bundles = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].filter(([, script = '']) => script.startsWith(`${BUNDLE_OPEN}const I18N_CATALOGS = `));
  assert.equal(bundles.length, 1, 'the Studio page inlines one Studio bundle');
  const [element = '', bundle = ''] = bundles[0] ?? [];
  assert.ok(bundle.endsWith(BUNDLE_CLOSE), 'the Studio bundle is one IIFE');
  return { html, markup: html.replace(element, () => ''), bundle };
}

const bundleBodyInTheGlobalScope = (bundle: string): string => bundle.slice(BUNDLE_OPEN.length, -BUNDLE_CLOSE.length);

function inputTypeOf(command: string, text: string): string {
  if (command === 'delete') return 'deleteContentBackward';
  return text === '\n' ? 'insertLineBreak' : 'insertText';
}

function focusedTextField(view: Window): HTMLInputElement | HTMLTextAreaElement | null {
  const field = view.document.activeElement;
  return field instanceof view.HTMLTextAreaElement || field instanceof view.HTMLInputElement ? field : null;
}

function editFocusedField(view: Window, command: string, text: string): boolean {
  const field = focusedTextField(view);
  if (!['insertText', 'delete'].includes(command) || field === null) return false;
  const inserted = command === 'delete' ? '' : text;
  const init = { bubbles: true, inputType: inputTypeOf(command, text), ...(command === 'delete' ? {} : { 'data': text }) };
  if (!field.dispatchEvent(new view.InputEvent('beforeinput', { ...init, cancelable: true }))) return true;
  const [start, end] = [field.selectionStart ?? 0, field.selectionEnd ?? 0];
  field.value = field.value.slice(0, start) + inserted + field.value.slice(end);
  field.setSelectionRange(start + inserted.length, start + inserted.length);
  field.dispatchEvent(new view.InputEvent('input', init));
  return true;
}

const ADJACENT_INSERTS = new Map<string, (element: Element, content: DocumentFragment) => void>([
  ['beforebegin', (element, content) => element.before(content)],
  ['afterbegin', (element, content) => element.prepend(content)],
  ['beforeend', (element, content) => element.append(content)],
  ['afterend', (element, content) => element.after(content)],
]);

function insertAdjacentHtmlInDocumentOrderAsBrowsersDo(view: Window): void {
  view.Element.prototype.insertAdjacentHTML = function insertAdjacentHTML(this: Element, position: string, html: string): void {
    const template = this.ownerDocument.createElement('template');
    template.innerHTML = html;
    const insert = ADJACENT_INSERTS.get(position.toLowerCase());
    if (insert === undefined) throw new TypeError(`insertAdjacentHTML has no position ${position}`);
    insert(this, template.content);
  };
}

function withLanguages(view: Window, languages: readonly string[]): void {
  Object.defineProperties(view.navigator, {
    languages: { value: Object.freeze([...languages]), configurable: true },
    language: { value: languages.at(0) ?? '', configurable: true },
  });
}

export function newWindow(options: WindowOptions = {}): Window {
  const view = new Window({ url: options.url ?? STUDIO_URL, width: options.width ?? 1280, height: options.height ?? 800, console, settings: BROWSER_SETTINGS });
  withLanguages(view, options.languages ?? ['en-US']);
  for (const [key, value] of Object.entries(options.storage ?? {})) view.localStorage.setItem(key, value);
  Object.assign(view.document, { execCommand: (command: string, _showUi: boolean, text = ''): boolean => editFocusedField(view, command, text) });
  insertAdjacentHtmlInDocumentOrderAsBrowsersDo(view);
  return view;
}

async function untilStudioIsReady(document: Window['document']): Promise<void> {
  await vitest.waitFor(() => assert.ok(document.documentElement.dataset['studioReady'], 'Studio has not finished booting'), { timeout: 10_000, interval: 1 });
  assert.equal(document.documentElement.dataset['studioReady'], '1', 'Studio failed to boot');
}

const withCatalogs = (body: string, catalogs: unknown): string => (catalogs ? body.replace(SHIPPED_CATALOGS, () => `const I18N_CATALOGS = ${JSON.stringify(catalogs)};\n`) : body);

function studioHost(options: StudioOptions): Record<string, unknown> {
  const desktop = options.desktop ? { __TAURI_INTERNALS__: { invoke: options.desktop } } : {};
  return { ...desktop, confirm: () => true, ...options.host };
}

async function openStudio(options: StudioOptions = {}): Promise<Studio> {
  const view = newWindow(options);
  Object.assign(view, studioHost(options));
  options.beforeBoot?.(view);
  const { markup, bundle } = studioPage(options.token ?? '');
  view.document.write(markup);
  runInContext(withCatalogs(bundleBodyInTheGlobalScope(bundle), options.catalogs), view, { filename: 'studio.js' });
  await untilStudioIsReady(view.document);
  return studioInWindow(view);
}

function elementById(view: Window, id: string): HTMLElement {
  const found = view.document.getElementById(id);
  if (found instanceof view.HTMLElement) return found;
  throw new Error(`the Studio page has no HTML element #${id}`);
}

function keyPress(view: Window, key: string, init: IKeyboardEventInit = {}): boolean {
  const event = new view.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  (view.document.activeElement ?? view.document.body).dispatchEvent(event);
  return event.defaultPrevented;
}

const settled = async (): Promise<void> => {
  for (let turn = 0; turn < 5; turn += 1) await new Promise(resolve => setTimeout(resolve, 0));
};

function studioInWindow(view: Window): Studio {
  const { document } = view;
  return {
    view,
    document,
    binding: name => contextValue(name, view),
    call: (name, ...args) => callable(contextValue(name, view), name)(...args),
    byId: id => elementById(view, id),
    key: (key, init) => keyPress(view, key, init),
    type(text) {
      elementById(view, 'ed').focus();
      for (const character of text) editFocusedField(view, 'insertText', character);
    },
    click: element => element.dispatchEvent(new view.MouseEvent('click', { bubbles: true, cancelable: true })),
    settle: settled,
    close: () => view.happyDOM.close(),
  };
}

export async function withStudio<Result>(options: StudioOptions, use: (studio: Studio) => Result | Promise<Result>): Promise<Result> {
  const studio = await openStudio(options);
  try {
    return await use(studio);
  } finally {
    await studio.close();
  }
}

export function shippedStudioCompiler(): StudioCompiler & { readonly studio: () => Studio } {
  let opened: Studio | null = null;
  beforeAll(async () => {
    opened = await openStudio();
  });
  afterAll(() => opened?.close());
  const studio = (): Studio => {
    if (opened === null) throw new Error('the shipped Studio compiler is asked before Studio opened');
    return opened;
  };
  return { ...studioCompilerOf(name => studio().binding(name)), studio };
}

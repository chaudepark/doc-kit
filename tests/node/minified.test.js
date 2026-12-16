import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
import { EventTarget } from 'happy-dom';
import { afterEach, test, vi } from 'vitest';
import zlib from 'node:zlib';
import { loadKitCss } from '../../packages/cli/cli/css.ts';
import { ENHANCE_JS, buildMarkdownFile, withReaderText } from '../../packages/cli/cli/page.ts';
import { catalogsDeclaration } from '../../packages/cli/cli/playground.ts';
import { classicScriptSource, studioJsModules } from '../../packages/cli/cli/studio-scripts.ts';
import { pageScriptJs } from './page-script.js';
import { REPO } from './run.js';
import { ENHANCE_OUTPUT } from '../../scripts/minify-js.ts';
import { newWindow, studioModuleJs, studioPage } from './studio-dom.js';

const STUDIO_DIR = `${REPO}/packages/cli/studio`;
const read = file => fs.readFileSync(file, 'utf-8');
const bytes = text => Buffer.byteLength(text, 'utf-8');
const ENHANCE_SOURCE = withReaderText(pageScriptJs().replace(/\n+$/, ''));
const PAGE_SCRIPT_BUDGET = { raw: 13_300, gzip: 5_200 };
const BUDGET_SLACK = 0.02;
const STUDIO_BUNDLE_OF_THE_SOURCES = '(() => {\n' + catalogsDeclaration() + studioJsModules(STUDIO_DIR).map(name => classicScriptSource(studioModuleJs(name))).join('\n') + '\n})();';

const KEY_VARIANTS = [{}, { key: 'g' }, { key: 'Escape' }, { key: 'Enter' }, { key: '/' }, { key: 'ArrowDown' }, { key: 'ArrowUp' }, { key: 'k', metaKey: true }];
const MOUSE_VARIANTS = [{}];
const MOUSE_EVENT = /^(?:click|dblclick|auxclick|contextmenu|mouse|pointer|wheel)/;
const FOCUS_EVENT = /^(?:focus|blur)/;
const FIELDS = 'input, textarea, select';
const CONTROLS = 'a, button, input, select, textarea, summary, label, [tabindex], [role], [data-term], [data-jump]';
const EVENT_FAMILIES = [
  { family: type => type.startsWith('key'), variants: KEY_VARIANTS, delegatedTo: FIELDS },
  { family: type => MOUSE_EVENT.test(type), variants: MOUSE_VARIANTS, delegatedTo: CONTROLS },
  { family: type => FOCUS_EVENT.test(type), variants: [{}], delegatedTo: CONTROLS },
];
const OTHER_EVENTS = { variants: [{}], delegatedTo: null };
const familyOf = type => EVENT_FAMILIES.find(({ family }) => family(type)) ?? OTHER_EVENTS;
const variantsOf = type => familyOf(type).variants;
const delegatedTo = type => familyOf(type).delegatedTo;
const MAX_STEPS = 4000;
const FIXED_NOW = 1_700_000_000_000;

afterEach(() => vi.restoreAllMocks());

function eventIn(window, type, variant) {
  const init = { bubbles: true, cancelable: true, ...variant };
  if (type.startsWith('key')) return new window.KeyboardEvent(type, init);
  if (MOUSE_EVENT.test(type)) return new window.MouseEvent(type, init);
  return new window.Event(type, init);
}

function pathOf(window, target) {
  const names = { window: target === window, document: target === window.document };
  const named = Object.keys(names).find(name => names[name]);
  if (named) return named;
  const steps = [];
  for (let node = target; node && node !== window.document; node = node.parentNode) steps.unshift(`${node.nodeName}${node.parentNode ? [...node.parentNode.childNodes].indexOf(node) : '?'}`);
  return steps.join('>');
}

const isInWindow = window => target => target === window || target === window.document || target.ownerDocument === window.document;
const argumentShape = value => (value !== null && typeof value === 'object' ? `${value.constructor?.name}${JSON.stringify(value)}` : String(value));

function sideEffectsOf(window) {
  const urls = { made: 0 };
  return {
    fetch: vi.spyOn(window, 'fetch').mockImplementation(() => Promise.reject(new window.TypeError('offline'))),
    open: vi.spyOn(window, 'open').mockReturnValue(null),
    print: window.print = vi.fn(),
    alert: window.alert = vi.fn(),
    confirm: window.confirm = vi.fn(() => true),
    replaceState: vi.spyOn(window.history, 'replaceState'),
    pushState: vi.spyOn(window.history, 'pushState'),
    clipboard: vi.spyOn(window.navigator.clipboard, 'writeText').mockResolvedValue(undefined),
    createObjectURL: vi.spyOn(window.URL, 'createObjectURL').mockImplementation(() => `blob:made-${(urls.made += 1)}`),
    revokeObjectURL: vi.spyOn(window.URL, 'revokeObjectURL').mockImplementation(() => {}),
    setItem: vi.spyOn(window.localStorage, 'setItem'),
    removeItem: vi.spyOn(window.localStorage, 'removeItem'),
  };
}

function withFixedClockAndDice(window) {
  vi.spyOn(window.Date, 'now').mockReturnValue(FIXED_NOW);
  vi.spyOn(window.performance, 'now').mockReturnValue(1000);
  vi.spyOn(window.Math, 'random').mockReturnValue(0.5);
  vi.spyOn(window.crypto, 'getRandomValues').mockImplementation(array => array.fill(7));
}

function browserFor({ html, desktop }) {
  const window = newWindow();
  window.document.write(html);
  withFixedClockAndDice(window);
  const effects = sideEffectsOf(window);
  if (desktop) window.__TAURI_INTERNALS__ = { invoke: effects.invoke = vi.fn(async () => null) };
  window.happyDOM.settings.timer.maxTimeout = 0;
  const listening = [vi.spyOn(EventTarget.prototype, 'addEventListener'), vi.spyOn(window, 'addEventListener')];
  return { window, effects, listening };
}

function stateOf({ window, effects }) {
  const { document } = window;
  const fields = [...document.querySelectorAll('input, textarea, select')].map(field => [field.value, field.checked, field.selectionStart]);
  const calls = Object.entries(effects).map(([name, effect]) => [name, effect.mock.calls.map(call => call.map(argumentShape))]);
  const state = [document.documentElement.outerHTML, fields, { ...window.localStorage }, { ...window.sessionStorage }, document.activeElement && pathOf(window, document.activeElement), window.location.href, calls];
  return crypto.createHash('sha256').update(JSON.stringify(state)).digest('hex');
}

async function settled(browser, label, act) {
  const outcome = { label, threw: '' };
  try {
    await act();
  } catch (error) {
    outcome.threw = error?.constructor?.name ?? typeof error;
  }
  await browser.window.happyDOM.waitUntilComplete();
  return { ...outcome, state: stateOf(browser) };
}

function targetsHearing(window, target, type) {
  const isTheWholePage = target === window || target === window.document;
  const delegated = isTheWholePage && delegatedTo(type);
  return delegated ? [window.document.body, ...window.document.querySelectorAll(delegated)] : [target];
}

const registrationsIn = (window, [onEveryTarget, onTheWindow]) => [
  ...onEveryTarget.mock.calls.map(([type], call) => ({ type, listener: onEveryTarget.mock.contexts[call] })).filter(({ listener }) => isInWindow(window)(listener)),
  ...onTheWindow.mock.calls.map(([type]) => ({ type, listener: window })),
];

function listenersOf({ window, listening }) {
  const listeners = new Set();
  const targets = new Map();
  registrationsIn(window, listening).forEach(({ type, listener }) => {
    listeners.add(`${pathOf(window, listener)} ${type}`);
    for (const target of targetsHearing(window, listener, type)) targets.set(`${pathOf(window, target)} ${type}`, { target, type });
  });
  return { listeners: listeners.size, targets };
}

async function fireEveryListener(browser, steps) {
  const { listeners, targets } = listenersOf(browser);
  for (const [key, { target, type }] of targets) {
    for (const variant of variantsOf(type)) steps.push(await settled(browser, `${key} ${JSON.stringify(variant)}`, () => target.dispatchEvent(eventIn(browser.window, type, variant))));
  }
  return listeners;
}

async function browserRun(page, script) {
  const browser = browserFor(page);
  const steps = [await settled(browser, 'load', () => vm.runInContext(script, browser.window))];
  const listeners = [];
  for (const round of [1, 2]) {
    listeners.push(await fireEveryListener(browser, steps));
    assert.ok(steps.length < MAX_STEPS, `round ${round} stays within ${MAX_STEPS} steps`);
  }
  await browser.window.happyDOM.close();
  vi.restoreAllMocks();
  return { steps, listeners: listeners.at(-1), changes: steps.filter((step, k) => k > 0 && step.state !== steps[k - 1].state).length };
}

async function assertTheSameBrowserRun(page, shipped, source, least) {
  const fromSource = await browserRun(page, source);
  const fromShipped = await browserRun(page, shipped);
  assert.ok(fromSource.listeners >= least.listeners, `the readable source listens to ${fromSource.listeners} events`);
  assert.ok(fromSource.changes >= least.changes, `the readable source changes the page in ${fromSource.changes} steps`);
  const differs = fromSource.steps.findIndex((step, k) => JSON.stringify(step) !== JSON.stringify(fromShipped.steps[k]));
  assert.equal(differs, -1, `the shipped script parts from its source at step ${differs}: ${JSON.stringify(fromSource.steps[differs])} vs ${JSON.stringify(fromShipped.steps[differs])}`);
  assert.equal(fromShipped.steps.length, fromSource.steps.length);
}

const kitchenSinkPage = () => buildMarkdownFile(`${REPO}/tests/fixtures/kitchen_sink.md`, { kitCss: loadKitCss() }).replace(ENHANCE_JS, '');

test('the page script every built page embeds is minified from its sources in packages/cli/src/', () => {
  assert.ok(bytes(ENHANCE_JS) < bytes(ENHANCE_SOURCE) * 0.7, `${bytes(ENHANCE_JS)} bytes shipped, ${bytes(ENHANCE_SOURCE)} in the source`);
  assert.doesNotMatch(ENHANCE_JS, /\n/, 'the shipped page script is one line');
  assert.doesNotMatch(ENHANCE_JS, /\brootElement\b|\bshowTheme\b/, 'its own bindings are renamed');
});

test('the page script every built page embeds stays within its byte budget, raw and gzipped, and the budget follows it down', () => {
  const shipped = Buffer.from(read(ENHANCE_OUTPUT).replace(/\n+$/, ''));
  const sizes = { raw: shipped.length, gzip: zlib.gzipSync(shipped, { level: 9 }).length };
  for (const [unit, budget] of Object.entries(PAGE_SCRIPT_BUDGET)) {
    assert.ok(sizes[unit] <= budget, `packages/cli/assets/enhance.js is ${sizes[unit]} bytes ${unit}, over its budget of ${budget}: every page carries it, so shrink it, or raise PAGE_SCRIPT_BUDGET with the reason in the commit`);
    assert.ok(sizes[unit] >= budget * (1 - BUDGET_SLACK), `packages/cli/assets/enhance.js is ${sizes[unit]} bytes ${unit}, more than ${BUDGET_SLACK * 100}% under its budget of ${budget}: lower PAGE_SCRIPT_BUDGET, so the script cannot grow back silently`);
  }
});

test('the shipped page script calls the browser exactly as its readable source does, at load and on every event', async () => {
  await assertTheSameBrowserRun({ html: kitchenSinkPage() }, ENHANCE_JS, ENHANCE_SOURCE, { listeners: 10, changes: 60 });
});

test('the shipped Studio bundle calls the browser exactly as its readable modules do, at load and on every event', async () => {
  const { markup, bundle: shipped } = studioPage();
  assert.ok(bytes(shipped) < bytes(STUDIO_BUNDLE_OF_THE_SOURCES) * 0.85, `${bytes(shipped)} bytes shipped, ${bytes(STUDIO_BUNDLE_OF_THE_SOURCES)} in the sources`);
  for (const desktop of [false, true]) await assertTheSameBrowserRun({ html: markup, desktop }, shipped, STUDIO_BUNDLE_OF_THE_SOURCES, { listeners: 90, changes: 150 });
});

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { runInContext } from 'node:vm';
import { type Element, EventTarget, type IKeyboardEventInit, Node, type Window } from 'happy-dom';
import { afterEach, test, vitest } from 'vitest';
import zlib from 'node:zlib';
import { loadKitCss } from '../../packages/cli/cli/css.ts';
import { ENHANCE_JS, buildMarkdownFile, withReaderText } from '../../packages/cli/cli/page.ts';
import { catalogsDeclaration } from '../../packages/cli/cli/playground.ts';
import { classicScriptSource, studioJsModules } from '../../packages/cli/cli/studio-scripts.ts';
import { pageScriptJs } from './page-script.ts';
import { REPO } from './run.ts';
import { ENHANCE_OUTPUT } from '../../scripts/minify-js.ts';
import { newWindow, studioModuleJs, studioPage } from './studio-dom.ts';

type Variant = Readonly<Pick<IKeyboardEventInit, 'key' | 'metaKey'>>;
type Listening = readonly [ReturnType<typeof spyOnEveryTarget>, ReturnType<typeof spyOnTheWindow>];

interface Effect {
  readonly mock: { readonly calls: readonly (readonly unknown[])[] };
}

interface Browser {
  readonly view: Window;
  readonly effects: Readonly<Record<string, Effect>>;
  readonly listening: Listening;
}

interface Step {
  readonly label: string;
  readonly threw: string;
  readonly state: string;
}

interface BrowserRun {
  readonly steps: readonly Step[];
  readonly listeners: number;
  readonly changes: number;
}

interface PageUnderTest {
  readonly html: string;
  readonly desktop?: boolean;
}

interface Scripts {
  readonly shipped: string;
  readonly source: string;
}

const STUDIO_DIR = `${REPO}/packages/cli/studio`;
const read = (file: string): string => fs.readFileSync(file, 'utf-8');
const bytes = (text: string): number => Buffer.byteLength(text, 'utf-8');
const ENHANCE_SOURCE = withReaderText(pageScriptJs().replace(/\n+$/, ''));
const PAGE_SCRIPT_BUDGET = { raw: 13_300, gzip: 5_200 };
const BUDGET_SLACK = 0.02;
const STUDIO_BUNDLE_OF_THE_SOURCES = '(() => {\n' + catalogsDeclaration() + studioJsModules(STUDIO_DIR).map(name => classicScriptSource(studioModuleJs(name))).join('\n') + '\n})();';

const KEY_VARIANTS: readonly Variant[] = [{}, { key: 'g' }, { key: 'Escape' }, { key: 'Enter' }, { key: '/' }, { key: 'ArrowDown' }, { key: 'ArrowUp' }, { key: 'k', metaKey: true }];
const MOUSE_VARIANTS: readonly Variant[] = [{}];
const MOUSE_EVENT = /^(?:click|dblclick|auxclick|contextmenu|mouse|pointer|wheel)/;
const FOCUS_EVENT = /^(?:focus|blur)/;
const FIELDS = 'input, textarea, select';
const CONTROLS = 'a, button, input, select, textarea, summary, label, [tabindex], [role], [data-term], [data-jump]';
const EVENT_FAMILIES = [
  { family: (type: string): boolean => type.startsWith('key'), variants: KEY_VARIANTS, delegatedTo: FIELDS },
  { family: (type: string): boolean => MOUSE_EVENT.test(type), variants: MOUSE_VARIANTS, delegatedTo: CONTROLS },
  { family: (type: string): boolean => FOCUS_EVENT.test(type), variants: [{}], delegatedTo: CONTROLS },
];
const OTHER_EVENTS = { variants: [{}], delegatedTo: null };
const familyOf = (type: string): { readonly variants: readonly Variant[]; readonly delegatedTo: string | null } => EVENT_FAMILIES.find(({ family }) => family(type)) ?? OTHER_EVENTS;
const variantsOf = (type: string): readonly Variant[] => familyOf(type).variants;
const delegatedTo = (type: string): string | null => familyOf(type).delegatedTo;
const MAX_STEPS = 4000;
const FIXED_NOW = 1_700_000_000_000;
const PRIMITIVE_CONSTRUCTORS = new Map([['string', 'String'], ['number', 'Number'], ['boolean', 'Boolean'], ['bigint', 'BigInt'], ['symbol', 'Symbol']]);

afterEach(() => {
  vitest.restoreAllMocks();
});

function eventIn(view: Window, type: string, variant: Variant): Window['Event']['prototype'] {
  const init = { bubbles: true, cancelable: true, ...variant };
  if (type.startsWith('key')) return new view.KeyboardEvent(type, init);
  if (MOUSE_EVENT.test(type)) return new view.MouseEvent(type, init);
  return new view.Event(type, init);
}

function nodeStep(node: Node): string {
  return `${node.nodeName}${node.parentNode ? [...node.parentNode.childNodes].indexOf(node) : '?'}`;
}

function pathOf(view: Window, target: EventTarget): string {
  if (target === view) return 'window';
  if (target === view.document) return 'document';
  const steps: string[] = [];
  for (let node = target instanceof Node ? target : null; node && node !== view.document; node = node.parentNode) steps.unshift(nodeStep(node));
  return steps.join('>');
}

const isInWindow = (view: Window) => (target: EventTarget): boolean => target === view || target === view.document || (target instanceof Node && target.ownerDocument === view.document);

function constructorName(value: unknown): string | undefined {
  if (typeof value === 'object' || typeof value === 'function') return value?.constructor?.name;
  return PRIMITIVE_CONSTRUCTORS.get(typeof value);
}

const argumentShape = (value: unknown): string => (value !== null && typeof value === 'object' ? `${constructorName(value)}${JSON.stringify(value)}` : String(value));

function dialogsOf(view: Window): Record<string, Effect> {
  const dialogs = { print: vitest.fn(), alert: vitest.fn(), confirm: vitest.fn(() => true) };
  Object.assign(view, dialogs);
  return dialogs;
}

function sideEffectsOf(view: Window): Record<string, Effect> {
  const urls = { made: 0 };
  return {
    fetch: vitest.spyOn(view, 'fetch').mockImplementation(() => Promise.reject(new view.TypeError('offline'))),
    open: vitest.spyOn(view, 'open').mockReturnValue(null),
    ...dialogsOf(view),
    replaceState: vitest.spyOn(view.history, 'replaceState'),
    pushState: vitest.spyOn(view.history, 'pushState'),
    clipboard: vitest.spyOn(view.navigator.clipboard, 'writeText').mockResolvedValue(undefined),
    createObjectURL: vitest.spyOn(view.URL, 'createObjectURL').mockImplementation(() => `blob:made-${(urls.made += 1)}`),
    revokeObjectURL: vitest.spyOn(view.URL, 'revokeObjectURL').mockImplementation(() => undefined),
    setItem: vitest.spyOn(view.localStorage, 'setItem'),
    removeItem: vitest.spyOn(view.localStorage, 'removeItem'),
  };
}

function withFixedClockAndDice(view: Window): void {
  vitest.spyOn(view.Date, 'now').mockReturnValue(FIXED_NOW);
  vitest.spyOn(view.performance, 'now').mockReturnValue(1000);
  vitest.spyOn(view.Math, 'random').mockReturnValue(0.5);
  vitest.spyOn(view.crypto, 'getRandomValues').mockImplementation(filledWithSevens);
}

function filledWithSevens<Values extends ArrayBufferView | null>(array: Values): Values {
  const fill: unknown = array === null ? undefined : Reflect.get(array, 'fill');
  if (typeof fill !== 'function') throw new TypeError('getRandomValues takes a typed array');
  Reflect.apply(fill, array, [7]);
  return array;
}

const spyOnEveryTarget = () => vitest.spyOn(EventTarget.prototype, 'addEventListener');
const spyOnTheWindow = (view: Window) => vitest.spyOn(view, 'addEventListener');

function desktopEffects(view: Window, desktop: boolean | undefined): Record<string, Effect> {
  if (!desktop) return {};
  const invoke = vitest.fn(async () => null);
  Object.assign(view, { __TAURI_INTERNALS__: { invoke } });
  return { invoke };
}

function browserFor({ html, desktop }: PageUnderTest): Browser {
  const view = newWindow();
  view.document.write(html);
  withFixedClockAndDice(view);
  const effects = sideEffectsOf(view);
  const effectsWithTheDesktop = { ...effects, ...desktopEffects(view, desktop) };
  view.happyDOM.settings.timer.maxTimeout = 0;
  const listening: Listening = [spyOnEveryTarget(), spyOnTheWindow(view)];
  return { view, effects: effectsWithTheDesktop, listening };
}

function fieldState(field: Element): unknown[] {
  return ['value', 'checked', 'selectionStart'].map(name => {
    const value: unknown = Reflect.get(field, name);
    return value;
  });
}

function stateOf({ view, effects }: Browser): string {
  const { document } = view;
  const fields = [...document.querySelectorAll('input, textarea, select')].map(fieldState);
  const calls = Object.entries(effects).map(([name, effect]) => [name, effect.mock.calls.map(call => call.map(argumentShape))]);
  const state = [document.documentElement.outerHTML, fields, { ...view.localStorage }, { ...view.sessionStorage }, document.activeElement && pathOf(view, document.activeElement), view.location.href, calls];
  return crypto.createHash('sha256').update(JSON.stringify(state)).digest('hex');
}

async function settled(browser: Browser, label: string, act: () => unknown): Promise<Step> {
  const outcome = { label, threw: '' };
  try {
    await act();
  } catch (error) {
    outcome.threw = constructorName(error) ?? typeof error;
  }
  await browser.view.happyDOM.waitUntilComplete();
  return { ...outcome, state: stateOf(browser) };
}

function targetsHearing(view: Window, target: EventTarget, type: string): EventTarget[] {
  const isTheWholePage = target === view || target === view.document;
  const delegated = isTheWholePage && delegatedTo(type);
  return delegated ? [view.document.body, ...view.document.querySelectorAll(delegated)] : [target];
}

const registrationsIn = (view: Window, [onEveryTarget, onTheWindow]: Listening): { type: string; listener: EventTarget }[] => [
  ...onEveryTarget.mock.calls.flatMap(([type], call) => {
    const listener = onEveryTarget.mock.contexts[call];
    return listener instanceof EventTarget && isInWindow(view)(listener) ? [{ type, listener }] : [];
  }),
  ...onTheWindow.mock.calls.map(([type]) => ({ type, listener: view })),
];

function listenersOf({ view, listening }: Browser): { listeners: number; targets: Map<string, { target: EventTarget; type: string }> } {
  const listeners = new Set<string>();
  const targets = new Map<string, { target: EventTarget; type: string }>();
  for (const { type, listener } of registrationsIn(view, listening)) {
    listeners.add(`${pathOf(view, listener)} ${type}`);
    for (const target of targetsHearing(view, listener, type)) targets.set(`${pathOf(view, target)} ${type}`, { target, type });
  }
  return { listeners: listeners.size, targets };
}

async function fireEveryListener(browser: Browser, steps: Step[]): Promise<number> {
  const { listeners, targets } = listenersOf(browser);
  for (const [key, { target, type }] of targets) {
    for (const variant of variantsOf(type)) steps.push(await settled(browser, `${key} ${JSON.stringify(variant)}`, () => target.dispatchEvent(eventIn(browser.view, type, variant))));
  }
  return listeners;
}

const changesIn = (steps: readonly Step[]): number => steps.filter((step, index) => index > 0 && step.state !== steps[index - 1]?.state).length;

async function browserRun(page: PageUnderTest, script: string): Promise<BrowserRun> {
  const browser = browserFor(page);
  const steps = [await settled(browser, 'load', () => {
    runInContext(script, browser.view);
  })];
  const listeners: number[] = [];
  for (const round of [1, 2]) {
    listeners.push(await fireEveryListener(browser, steps));
    assert.ok(steps.length < MAX_STEPS, `round ${round} stays within ${MAX_STEPS} steps`);
  }
  await browser.view.happyDOM.close();
  vitest.restoreAllMocks();
  return { steps, listeners: listeners.at(-1) ?? 0, changes: changesIn(steps) };
}

async function assertTheSameBrowserRun(page: PageUnderTest, scripts: Scripts, least: Omit<BrowserRun, 'steps'>): Promise<void> {
  const fromSource = await browserRun(page, scripts.source);
  const fromShipped = await browserRun(page, scripts.shipped);
  assert.ok(fromSource.listeners >= least.listeners, `the readable source listens to ${fromSource.listeners} events`);
  assert.ok(fromSource.changes >= least.changes, `the readable source changes the page in ${fromSource.changes} steps`);
  const differs = fromSource.steps.findIndex((step, index) => JSON.stringify(step) !== JSON.stringify(fromShipped.steps[index]));
  assert.equal(differs, -1, `the shipped script parts from its source at step ${differs}: ${JSON.stringify(fromSource.steps[differs])} vs ${JSON.stringify(fromShipped.steps[differs])}`);
  assert.equal(fromShipped.steps.length, fromSource.steps.length);
}

const kitchenSinkPage = (): string => buildMarkdownFile(`${REPO}/tests/fixtures/kitchen_sink.md`, { kitCss: loadKitCss() }).replace(ENHANCE_JS, '');

test('the page script every built page embeds is minified from its sources in packages/cli/src/', () => {
  assert.ok(bytes(ENHANCE_JS) < bytes(ENHANCE_SOURCE) * 0.7, `${bytes(ENHANCE_JS)} bytes shipped, ${bytes(ENHANCE_SOURCE)} in the source`);
  assert.doesNotMatch(ENHANCE_JS, /\n/, 'the shipped page script is one line');
  assert.doesNotMatch(ENHANCE_JS, /\brootElement\b|\bshowTheme\b/, 'its own bindings are renamed');
});

test('the page script every built page embeds stays within its byte budget, raw and gzipped, and the budget follows it down', () => {
  const shipped = Buffer.from(read(ENHANCE_OUTPUT).replace(/\n+$/, ''));
  const sizes = { raw: shipped.length, gzip: zlib.gzipSync(shipped, { level: 9 }).length };
  for (const [unit, budget, size] of [['raw', PAGE_SCRIPT_BUDGET.raw, sizes.raw], ['gzip', PAGE_SCRIPT_BUDGET.gzip, sizes.gzip]] as const) {
    assert.ok(size <= budget, `packages/cli/assets/enhance.js is ${size} bytes ${unit}, over its budget of ${budget}: every page carries it, so shrink it, or raise PAGE_SCRIPT_BUDGET with the reason in the commit`);
    assert.ok(size >= budget * (1 - BUDGET_SLACK), `packages/cli/assets/enhance.js is ${size} bytes ${unit}, more than ${BUDGET_SLACK * 100}% under its budget of ${budget}: lower PAGE_SCRIPT_BUDGET, so the script cannot grow back silently`);
  }
});

test('the shipped page script calls the browser exactly as its readable source does, at load and on every event', async () => {
  await assertTheSameBrowserRun({ html: kitchenSinkPage() }, { shipped: ENHANCE_JS, source: ENHANCE_SOURCE }, { listeners: 10, changes: 60 });
});

test('the shipped Studio bundle calls the browser exactly as its readable modules do, at load and on every event', async () => {
  const { markup, bundle: shipped } = studioPage();
  assert.ok(bytes(shipped) < bytes(STUDIO_BUNDLE_OF_THE_SOURCES) * 0.85, `${bytes(shipped)} bytes shipped, ${bytes(STUDIO_BUNDLE_OF_THE_SOURCES)} in the sources`);
  for (const desktop of [false, true]) await assertTheSameBrowserRun({ html: markup, desktop }, { shipped, source: STUDIO_BUNDLE_OF_THE_SOURCES }, { listeners: 90, changes: 150 });
});

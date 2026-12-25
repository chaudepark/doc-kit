import assert from 'node:assert/strict';
import type { Window } from 'happy-dom';
import { test } from 'vitest';
import { withReaderText } from '../../packages/cli/cli/page.ts';
import { compileMd } from '../../packages/cli/studio/js/compiler.ts';
import { read } from './compiler-spec-support.ts';
import { declarations } from './css-ast.ts';
import { pageScriptJs } from './page-script.ts';
import { newWindow } from './studio-dom.ts';
import { runScriptElement } from './studio-preview.ts';

const KIT_CSS = 'packages/cli/src/kit.css';
const STUDIO_CSS = 'packages/cli/studio/styles/studio.css';
const MORE_CONTRAST = '@media (prefers-contrast: more)';
const FORCED_COLORS = '@media (forced-colors: active)';
const COARSE_POINTER = '@media (pointer: coarse)';
const GUIDE = '# Guide\n\nRead this.\n';
const page = (markdown: string): string => compileMd(markdown, 'doc.md', {}).fullHtml;

class SpokenUtterance {
  lang = '';
  rate = 1;
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
}

function openPage(markdown: string, options: { storage?: Record<string, string>; rates?: number[] } = {}): Window {
  const view = newWindow({ storage: options.storage ?? {} });
  view.document.write(page(markdown));
  if (options.rates) {
    const { rates } = options;
    Object.assign(view, { SpeechSynthesisUtterance: SpokenUtterance, speechSynthesis: { cancel: () => undefined, getVoices: () => [], speak: (utterance: SpokenUtterance) => rates.push(utterance.rate) } });
    Object.defineProperty(view.HTMLElement.prototype, 'offsetParent', { get: () => view.document.body, configurable: true });
    Object.assign(view.HTMLElement.prototype, { scrollIntoView: () => undefined });
  }
  runScriptElement(view, withReaderText(pageScriptJs()));
  return view;
}

function click(view: Window, selector: string): void {
  const element = view.document.querySelector(selector);
  assert.ok(element, selector);
  element.dispatchEvent(new view.MouseEvent('click', { bubbles: true, cancelable: true }));
}

const textOf = (view: Window, selector: string): string | undefined => view.document.querySelector(selector)?.textContent;

test('every page has a reading speed button beside Listen, in the language of the page', () => {
  assert.ok(page(GUIDE).includes('>Listen</button><button type="button" data-speech-rate title="Reading speed">Normal</button>'));
  assert.ok(page('# 手引き\n\nこれを読みます。\n').includes('>聴く</button><button type="button" data-speech-rate title="読み上げの速さ">ふつう</button>'));
});

function listenBriefly(view: Window): void {
  click(view, '[data-speak-page]');
  click(view, '[data-speak-page]');
}

function assertTheNextSpeed(view: Window, label: string, saved: string): void {
  click(view, '[data-speech-rate]');
  assert.equal(textOf(view, '[data-speech-rate]'), label);
  assert.equal(view.localStorage.getItem('dk-speech-rate'), saved);
  listenBriefly(view);
}

test('the reading speed button cycles normal, fast, slow, is kept for the next visit, and sets the rate of the voice', async () => {
  const rates: number[] = [];
  const view = openPage(GUIDE, { rates });
  listenBriefly(view);
  for (const [label, saved] of [['Fast', '1.25'], ['Slow', '0.8'], ['Normal', '1']] as const) assertTheNextSpeed(view, label, saved);
  assert.deepEqual(rates, [1, 1.25, 0.8, 1]);
  await view.happyDOM.close();
});

test('a page opens at the reading speed the reader last chose, and ignores a speed it does not offer', async () => {
  const rates: number[] = [];
  const slow = openPage(GUIDE, { storage: { 'dk-speech-rate': '0.8' }, rates });
  assert.equal(textOf(slow, '[data-speech-rate]'), 'Slow');
  click(slow, '[data-speak-page]');
  assert.deepEqual(rates, [0.8]);
  const unknown = openPage(GUIDE, { storage: { 'dk-speech-rate': '9' }, rates: [] });
  assert.equal(textOf(unknown, '[data-speech-rate]'), 'Normal');
  await Promise.all([slow.happyDOM.close(), unknown.happyDOM.close()]);
});

test('a browser that cannot speak shows no reading speed button', async () => {
  const view = openPage(GUIDE);
  assert.equal(view.document.querySelector('[data-speech-rate], [data-speak-page]'), null);
  await view.happyDOM.close();
});

test('the text size has four steps up to 150%, and the largest is kept for the next visit', async () => {
  const sizes = [...page(GUIDE).matchAll(/data-set-scale="([a-z]+)" aria-pressed="(?:true|false)" title="([0-9]+%)"/g)].map(([, scale, percent]) => [scale, percent]);
  assert.deepEqual(sizes, [['md', '100%'], ['lg', '115%'], ['xl', '130%'], ['xxl', '150%']]);
  const css = read(KIT_CSS);
  assert.deepEqual(sizes.slice(1).map(([scale]) => declarations(css, `:root[data-scale="${scale}"]`)['font-size']), ['115%', '130%', '150%']);
  const view = openPage(GUIDE);
  click(view, '[data-set-scale="xxl"]');
  assert.equal(view.document.documentElement.getAttribute('data-scale'), 'xxl');
  assert.equal(view.document.querySelector('[data-set-scale="xxl"]')?.getAttribute('aria-pressed'), 'true');
  assert.equal(view.localStorage.getItem('dk-scale'), 'xxl');
  await view.happyDOM.close();
});

test('the header controls wrap instead of overflowing, and are 44px tall under a finger', () => {
  const css = read(KIT_CSS);
  assert.equal(declarations(css, '.dk-controls')['flex-wrap'], 'wrap');
  assert.deepEqual(declarations(css, '.dk-seg button', COARSE_POINTER), { 'min-width': '2.75rem', height: '2.75rem' });
});

test('a reader who asks for more contrast gets stronger borders, muted text and focus ring', () => {
  const tokens = declarations(read(KIT_CSS), ':root:root', MORE_CONTRAST);
  assert.deepEqual(tokens, {
    '--border-subtle': 'var(--border-strong)',
    '--border-strong': 'var(--ink-muted)',
    '--ink-muted': 'var(--ink-secondary)',
    '--accent-border': 'var(--accent)',
    '--focus-ring': 'var(--accent)',
  });
  assert.equal(declarations(read(KIT_CSS), '.dk-seg button[aria-pressed="true"]', MORE_CONTRAST)['outline'], '1px solid currentColor');
  const studio = declarations(read(STUDIO_CSS), ':root', MORE_CONTRAST);
  assert.deepEqual(studio, { '--bd': 'var(--bd3)', '--bd2': 'var(--mut)', '--mut': 'var(--fg2)', '--acc-bd': 'var(--acc)' });
});

test('forced colours keep button borders, the pressed state, the focus outline and callout edges', () => {
  const css = read(KIT_CSS);
  assert.equal(declarations(css, '.dk-seg button', FORCED_COLORS)['border'], '1px solid ButtonText');
  assert.deepEqual(declarations(css, '.dk-seg button[aria-pressed="true"]', FORCED_COLORS), { 'forced-color-adjust': 'none', color: 'HighlightText', background: 'Highlight', 'border-color': 'Highlight' });
  assert.equal(declarations(css, ':focus-visible', FORCED_COLORS)['outline-color'], 'Highlight');
  assert.equal(declarations(css, '.dk-callout, .dk-analogy', FORCED_COLORS)['border-color'], 'CanvasText');
  const studio = read(STUDIO_CSS);
  assert.equal(declarations(studio, '.st-seg button', FORCED_COLORS)['border'], '1px solid ButtonText');
  assert.deepEqual(declarations(studio, '.st-seg button[aria-pressed="true"], .st-foot-btn[aria-pressed="true"], .st-side-item.active, .st-menu-item.active, .st-cmd-item.active', FORCED_COLORS), { 'forced-color-adjust': 'none', color: 'HighlightText', background: 'Highlight', 'border-color': 'Highlight' });
  assert.equal(declarations(studio, ':focus-visible', FORCED_COLORS)['outline-color'], 'Highlight');
});

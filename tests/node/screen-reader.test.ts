import assert from 'node:assert/strict';
import type { Element, Window } from 'happy-dom';
import { test } from 'vitest';
import { withReaderText } from '../../packages/cli/cli/page.ts';
import { compileMd } from '../../packages/cli/studio/js/compiler.ts';
import { read } from './compiler-spec-support.ts';
import { declarations } from './css-ast.ts';
import { pageScriptJs } from './page-script.ts';
import { newWindow } from './studio-dom.ts';
import { runScriptElement } from './studio-preview.ts';

const KIT_CSS = 'packages/cli/src/kit.css';
const GUIDE = '# Guide\n\nThe API answers.\n\n## Setup steps\n\nInstall it.\n\n## Usage notes\n\nRun it.\n\n## Words\n\n:::glossary\nAPI: The front desk of a program.\n:::\n';
const JA_GUIDE = '# 手引き\n\nこれを読みます。\n\n## 準備の手順\n\n入れます。\n\n## 使い方の手順\n\n動かします。\n';
const VIEWS = '# Guide\n\n:::home\nStart here.\n:::\n\n:::view setup\n## Setup\n\nInstall it.\n:::\n';
const page = (markdown: string): string => compileMd(markdown, 'doc.md', {}).fullHtml;

async function onPage(markdown: string, read: (view: Window) => void): Promise<void> {
  const view = newWindow();
  view.document.write(page(markdown));
  runScriptElement(view, withReaderText(pageScriptJs()));
  read(view);
  await view.happyDOM.close();
}

function found(view: Window, selector: string): Element {
  const element = view.document.querySelector(selector);
  assert.ok(element, selector);
  return element;
}

function focus(view: Window, selector: string): void {
  const element = found(view, selector);
  assert.ok(element instanceof view.HTMLElement, selector);
  element.focus();
}
const focusedId = (view: Window): string => view.document.activeElement?.id ?? '';
const liveText = (view: Window): string => found(view, '#dk-live').textContent;
const focusIsOn = (view: Window, selector: string): boolean => view.document.activeElement === found(view, selector);
const EXPLANATION = 'API: The front desk of a program.';
const HITS = '#dk-search-res [data-jump]';

function click(view: Window, selector: string): boolean {
  return !found(view, selector).dispatchEvent(new view.MouseEvent('click', { bubbles: true, cancelable: true }));
}

function press(view: Window, key: string, shiftKey = false): boolean {
  const target = view.document.activeElement ?? view.document.body;
  return !target.dispatchEvent(new view.KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }));
}

function search(view: Window, query: string): void {
  const input = found(view, '#dk-search');
  Object.assign(input, { value: query });
  input.dispatchEvent(new view.Event('input', { bubbles: true }));
}

test('every page starts with a skip link to its main content, in the language of the page', () => {
  assert.ok(page(GUIDE).includes('<body>\n<a class="dk-skip" href="#all">Skip to main content</a>\n'));
  assert.ok(page(JA_GUIDE).includes('<body>\n<a class="dk-skip" href="#all">本文へスキップ</a>\n'));
  assert.ok(page(GUIDE).includes('<main class="dk-main" id="all" tabindex="-1">'), 'main can take the focus');
});

test('the skip link is off the screen until it has the focus, and never on paper', () => {
  const css = read(KIT_CSS);
  assert.equal(declarations(css, '.dk-skip')['transform'], 'translateY(-200%)');
  assert.equal(declarations(css, '.dk-skip:focus')['transform'], 'none');
  assert.match(css.split('@media print')[1] ?? '', /\.dk-skip[^{]*\{ display: none !important; \}/);
});

test('following the skip link moves the focus to main and keeps the view the reader chose', () => onPage(VIEWS, view => {
  assert.ok(click(view, '.dk-skip'), 'the page script follows the link itself, so the address and the view it shows stay');
  assert.equal(focusedId(view), 'all');
}));

test('a term points at the open balloon as its description, and no longer once the balloon closes', () => onPage(GUIDE, view => {
  const term = found(view, '.dk-term');
  focus(view, '.dk-term');
  assert.equal(term.getAttribute('aria-describedby'), 'dk-balloon');
  assert.equal(found(view, '#dk-balloon').getAttribute('role'), 'tooltip');
  assert.equal(liveText(view), '', 'the focused term reads its description, so nothing is announced a second time');
  click(view, '.dk-term');
  assert.equal(liveText(view), '', 'pinning the balloon the focus already opened announces nothing more');
  press(view, 'Escape');
  assert.deepEqual([term.hasAttribute('aria-describedby'), term.getAttribute('aria-expanded')], [false, 'false']);
}));

test('pinning a term the focus did not open announces its explanation politely, and closing clears it', () => onPage(GUIDE, view => {
  assert.equal(found(view, '#dk-live').getAttribute('aria-live'), 'polite');
  click(view, '.dk-term');
  assert.equal(liveText(view), EXPLANATION);
  assert.equal(found(view, '.dk-term').getAttribute('aria-describedby'), 'dk-balloon');
  click(view, '.dk-term');
  assert.equal(liveText(view), '');
  focus(view, '.dk-term');
  press(view, 'Escape');
  click(view, '.dk-term');
  assert.equal(liveText(view), EXPLANATION, 'a focused term whose balloon was closed is announced when pinned');
}));

test('the open glossary drawer keeps Tab and Shift+Tab inside it', () => onPage(GUIDE, view => {
  assert.equal(press(view, 'Tab'), false, 'Tab is left alone while the drawer is closed');
  click(view, '[data-open-glossary]');
  assert.equal(focusedId(view), 'dk-drawer-in');
  assert.ok(press(view, 'Tab'), 'Tab on the last stop is taken over');
  assert.ok(focusIsOn(view, '[data-close-glossary]'), 'Tab wraps to the first stop');
  assert.ok(press(view, 'Tab', true), 'Shift+Tab on the first stop is taken over');
  assert.equal(focusedId(view), 'dk-drawer-in', 'Shift+Tab wraps to the last stop');
  assert.equal(press(view, 'Tab', true), false, 'between the stops the browser moves the focus');
}));

test('closing the glossary drawer gives the focus back to the button that opened it', () => onPage(GUIDE, view => {
  focus(view, '[data-open-glossary]');
  click(view, '[data-open-glossary]');
  assert.equal(focusedId(view), 'dk-drawer-in');
  press(view, 'Escape');
  assert.ok(focusIsOn(view, '[data-open-glossary]'));
}));

test('a drawer opened from a balloon puts the focus on its entry, keeps Tab inside and gives the focus back to the term', () => onPage(GUIDE, view => {
  focus(view, '.dk-term');
  click(view, '.dk-term');
  click(view, '#dk-balloon-m');
  assert.ok(found(view, '#dk-drawer').classList.contains('is-open'));
  assert.ok(focusIsOn(view, '.dk-drawer-item'), 'the entry the reader asked for has the focus, so it is read');
  assert.ok(press(view, 'Tab'));
  assert.ok(focusIsOn(view, '[data-close-glossary]'), 'Tab from the entry goes to the first stop, not out of the drawer');
  press(view, 'Escape');
  assert.ok(focusIsOn(view, '.dk-term'));
}));

test('search announces how many matches it shows, or that there are none', () => onPage(GUIDE, view => {
  search(view, 'steps');
  assert.equal(liveText(view), 'Matches: 1');
  search(view, 's');
  assert.equal(liveText(view), `Matches: ${view.document.querySelectorAll(HITS).length}`);
  search(view, 'zzz');
  assert.equal(liveText(view), 'No matches');
  search(view, '');
  assert.equal(liveText(view), '');
}));

test('search announces its matches in the language of the page', () => onPage(JA_GUIDE, view => {
  search(view, '手順');
  assert.equal(liveText(view), '2 件見つかりました');
}));

test('the arrow keys move across the search results, where Enter follows the chosen one', () => onPage(GUIDE, view => {
  focus(view, '#dk-search');
  assert.equal(press(view, 'ArrowDown'), false, 'with no results the key is left alone');
  search(view, 's');
  const hits = [...view.document.querySelectorAll(HITS)];
  assert.ok(press(view, 'ArrowDown') && hits.length >= 2, 'the key is taken over and the query has two results');
  assert.deepEqual([view.document.activeElement, hits[0]?.tagName], [hits[0], 'BUTTON'], 'the first result has the focus and is a button, so Enter follows it');
  press(view, 'ArrowDown');
  assert.equal(view.document.activeElement, hits[1]);
  press(view, 'ArrowUp');
  assert.ok(press(view, 'ArrowUp') && focusedId(view) === 'dk-search' && !press(view, 'ArrowUp'), 'the keys go back to the field, and above it are left alone');
}));

test('Escape on a search result closes the results and gives the focus back to the search field', () => onPage(GUIDE, view => {
  focus(view, '#dk-search');
  search(view, 's');
  press(view, 'ArrowDown');
  assert.ok(focusIsOn(view, HITS));
  press(view, 'Escape');
  assert.equal(focusedId(view), 'dk-search');
  assert.equal(found(view, '#dk-search-res').classList.contains('is-open'), false);
}));

test('the open drawer is visible at once, so a browser lets the focus move into it', () => {
  assert.equal(declarations(read(KIT_CSS), '.dk-drawer.is-open')['transition-property'], 'transform', 'visibility waits only while the drawer closes');
});

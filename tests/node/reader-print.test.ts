import assert from 'node:assert/strict';
import type { Window } from 'happy-dom';
import { test } from 'vitest';
import { withReaderText } from '../../packages/cli/cli/page.ts';
import { compileMd } from '../../packages/cli/studio/js/compiler.ts';
import { read } from './compiler-spec-support.ts';
import { declarations, rulesFor } from './css-ast.ts';
import { pageScriptJs } from './page-script.ts';
import { newWindow } from './studio-dom.ts';
import { runScriptElement } from './studio-preview.ts';

const KIT_CSS = 'packages/cli/src/kit.css';
const PRINT = '@media print';
const GLOSSARY_GUIDE = '# Guide\n\nThe API answers.\n\n## Words\n\n:::glossary\nAPI: The front desk of a program.\n:::\n';
const page = (markdown: string): string => compileMd(markdown, 'doc.md', {}).fullHtml;

function openPage(markdown: string): Window {
  const view = newWindow();
  view.document.write(page(markdown));
  runScriptElement(view, withReaderText(pageScriptJs()));
  return view;
}

function click(view: Window, selector: string): void {
  const element = view.document.querySelector(selector);
  assert.ok(element, selector);
  element.dispatchEvent(new view.MouseEvent('click', { bubbles: true, cancelable: true }));
}

test('every page has a print button in the language of the page', () => {
  assert.ok(page('# Guide\n\nRead this.\n').includes('<button type="button" data-print-page>Print</button>'));
  assert.ok(page('# 手引き\n\nこれを読みます。\n').includes('<button type="button" data-print-page>印刷</button>'));
});

test('the print button closes the glossary drawer, then prints the page', async () => {
  const view = openPage(GLOSSARY_GUIDE);
  const printed: boolean[] = [];
  const drawerIsOpen = (): boolean => view.document.getElementById('dk-drawer')?.classList.contains('is-open') ?? false;
  Object.assign(view, { print: () => printed.push(drawerIsOpen()) });
  click(view, '[data-open-glossary]');
  assert.ok(drawerIsOpen(), 'the glossary button opens the drawer');
  click(view, '[data-print-page]');
  assert.deepEqual(printed, [false], 'the page prints once, with the drawer closed');
  await view.happyDOM.close();
});

test('paper keeps the glossary the page shows and drops the screen-only controls, sidebar and overlays', () => {
  const printRules = read(KIT_CSS).split(PRINT)[1] ?? '';
  const hidden = /\n\s*([^{}]*)\{ display: none !important; \}/.exec(printRules)?.[1] ?? '';
  for (const screenOnly of ['.dk-controls', '.dk-toc', '.dk-tabs', '.dk-search-wrap', '.dk-drawer', '.dk-balloon-pop']) assert.ok(hidden.split(', ').includes(screenOnly), `${screenOnly} stays off paper`);
  assert.doesNotMatch(printRules, /\.dk-glossary\b[^{]*\{[^}]*display:\s*none/);
});

test('paper follows the reading depth the reader chose', () => {
  const css = read(KIT_CSS);
  assert.equal(declarations(css, ':root[data-depth="simple"] .dk-deep:not(.is-expanded)', PRINT)['display'], 'none');
  assert.equal(rulesFor(css, '.dk-deep-body, .dk-picker-panel', PRINT).length, 0, 'no print rule forces a folded :::deep open');
  assert.equal(declarations(css, ':root:not([data-depth="simple"]) .dk-simple')['display'], 'none', ':::simple prints only in the simple view');
});

test('paper stays clear without colour: boxes keep a border, highlights an underline, links their address', () => {
  const css = read(KIT_CSS);
  assert.equal(declarations(css, '.dk-callout, .dk-code, .dk-check-wrap', PRINT)['border-color'], 'var(--border-strong)');
  assert.equal(declarations(css, '.dk-callout', PRINT)['border-inline-start-width'], '4px');
  assert.equal(declarations(css, '.dk-mark', PRINT)['border-block-end'], '2px solid currentColor');
  const address = declarations(css, '.dk-main a[href^="http"]:not(.dk-tab, .dk-card, .dk-anchor, .dk-url)::after', PRINT);
  assert.equal(address['content'], '" (" attr(href) ")"');
  assert.equal(address['overflow-wrap'], 'anywhere');
});

test('a link whose text is its address is marked, so paper does not print the address twice', () => {
  const built = page('# Guide\n\nSee [https://example.com/a](https://example.com/a) and [the site](https://example.com/b).\n');
  assert.ok(built.includes('<a class="dk-url" href="https://example.com/a">https://example.com/a</a>'));
  assert.ok(built.includes('<a href="https://example.com/b">the site</a>'));
});

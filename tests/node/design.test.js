import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { compileMd, pageAroundFragment } from '../../packages/cli/studio/js/compiler.ts';
import { checkPageHtml } from '../../packages/cli/cli/check.js';
import { auditWcagCss, minifyCss, purpleColors } from '../../packages/cli/cli/css.js';
import { ENHANCE_JS, localImageReader } from '../../packages/cli/cli/page.ts';
import { pageScriptFiles } from './page-script.js';
import { REPO } from './run.js';

const SRC_CSS = `${REPO}/packages/cli/src/kit.css`;
const BUILT_CSS = `${REPO}/packages/cli/assets/kit.css`;
const read = file => fs.readFileSync(file, 'utf-8');
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const jsFilesIn = dir => fs.readdirSync(`${REPO}/${dir}`).filter(name => /\.[jt]s$/.test(name)).sort().map(name => `${REPO}/${dir}/${name}`);
const mdFilesIn = dir => fs.readdirSync(`${REPO}/${dir}`).filter(name => name.endsWith('.md')).sort().map(name => `${REPO}/${dir}/${name}`);
function indexIn(text, needle) {
  const at = text.indexOf(needle);
  assert.ok(at >= 0, `missing ${needle}`);
  return at;
}
const PY_WORD = String.raw`[\p{L}\p{N}_]`;
const pySplit = text => text.split(/\s+/u).filter(part => part !== '');

test('built css matches src', () => {
  const expected = minifyCss(read(SRC_CSS)) + '\n';
  assert.equal(read(BUILT_CSS), expected, 'packages/cli/assets/kit.css is behind packages/cli/src/kit.css — run dockit minify');
});

test('zero purple and zero framework bloat', () => {
  const css = read(BUILT_CSS);
  assert.ok(!css.toLowerCase().includes('daisyui'));
  assert.ok(!css.toLowerCase().includes('tailwindcss'));
  assert.deepEqual(purpleColors(css), []);
  assert.deepEqual(purpleColors(read(SRC_CSS)), []);
  assert.ok(Buffer.byteLength(css, 'utf-8') < 45 * 1024, 'kit.css should remain lightweight (< 45 KB)');
});

const REQUIRED_WCAG_TOKENS = ['--bg-canvas', '--bg-surface', '--bg-elevated', '--bg-subtle', '--ink-primary', '--ink-body', '--ink-secondary', '--ink-muted', '--accent', '--accent-ink', '--status-analogy'];
const hexTokens = block => Object.fromEntries([...block.matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\b/g)].map(m => [m[1], m[2]]));
const missingTokens = tokens => REQUIRED_WCAG_TOKENS.filter(name => !Object.hasOwn(tokens, name));
const replaceAfter = (css, at, from, to) => css.slice(0, at) + css.slice(at).replace(from, to);

function lowContrastCases(built) {
  const lightAt = indexIn(built, ':root[data-theme');
  const printAt = indexIn(built, '@media print');
  return [
    ['dark', built.replace('--ink-primary:#f4f6f9', '--ink-primary:#555555'), '[dark]: --ink-primary'],
    ['light', replaceAfter(built, lightAt, '--ink-muted:', '--ink-muted:#aaaaaa;--x:'), '[light]: --ink-muted'],
    ['status', replaceAfter(built, lightAt, '--status-warn:#9a5b00', '--status-warn:#c08a30'), '[light]: --status-warn'],
    ['hover', built.replace('--accent-hover:#96caff', '--accent-hover:#3a4a60'), '[dark]: --accent-hover'],
    ['print', replaceAfter(built, printAt, '--ink-muted:', '--ink-muted:#bbbbbb;--x:'), '[print]: --ink-muted'],
  ];
}

function assertEveryErrorNames(label, errs, failingToken) {
  assert.ok(errs.length > 0, label);
  for (const err of errs) assert.match(err, new RegExp(`WCAG AA+ contrast failure ${escapeRegExp(failingToken)}`));
}

test('wcag aa contrast all pairs', () => {
  const css = read(SRC_CSS);
  const noPrint = css.replace(/@media\s+print\s*\{[\s\S]*\}\s*$/, '');
  const darkM = noPrint.match(/:root\s*\{([^}]+)\}/);
  const lightM = noPrint.match(/:root\[data-theme=["']?light["']?\]\s*\{([^}]+)\}/);
  assert.ok(darkM, 'missing :root dark theme block in packages/cli/src/kit.css');
  assert.ok(lightM, "missing :root[data-theme='light'] block in packages/cli/src/kit.css");
  assert.deepEqual(missingTokens(hexTokens(darkM[1])), [], 'missing required dark WCAG tokens in packages/cli/src/kit.css');
  assert.deepEqual(missingTokens(hexTokens(lightM[1])), [], 'missing required light WCAG tokens in packages/cli/src/kit.css');
  const errors = auditWcagCss(css);
  assert.deepEqual(errors, [], `WCAG AA contrast errors: ${errors}`);
  const built = read(BUILT_CSS);
  for (const [label, lowContrastCss, failingToken] of lowContrastCases(built)) assertEveryErrorNames(label, auditWcagCss(lowContrastCss), failingToken);
  assert.ok(auditWcagCss('').includes('WCAG audit: no :root dark theme tokens found'));
  const noLight = built.replace(/:root\[data-theme=[^{]*\{[^}]*\}/g, '');
  assert.ok(auditWcagCss(noLight).includes('WCAG audit: no :root[data-theme=light] theme tokens found'));
  const rgb = built.replace('--ink-body:#dde1e8', '--ink-body:rgb(221,225,232)');
  assert.deepEqual(auditWcagCss(rgb), ['WCAG audit [dark]: --ink-body is missing or not a #rgb / #rrggbb color']);
});

const PURPLE = ['rebeccapurple', 'Purple', 'violet', '#605dff', '#663399', '#639', '#663399cc', 'rgb(102, 51, 153)', 'rgba(102 51 153 / 50%)', 'hsl(270 50% 40%)', 'oklch(58% 0.233 277.117)'];
const NOT_PURPLE = ['#6eb4ff', '#0f5cc0', '#0000ff', 'royalblue', 'midnightblue', '#202328', 'lavender', 'deeppink', '#b42318', 'transparent'];

test('purple is found in any css colour spelling and neutrals blues and selectors are not issue 122', () => {
  for (const color of PURPLE) assert.deepEqual(purpleColors(`.x { color: ${color}; }`), [color], color);
  for (const color of NOT_PURPLE) assert.deepEqual(purpleColors(`.x { color: ${color}; }`), [], color);
  assert.deepEqual(purpleColors('#bad, .purple, #add:hover { color: #111214; animation: fade 1s; } /* purple */'), []);
});

const assemblePage = (title, body, kit) => pageAroundFragment(body, { title, lang: 'en' }, { kitCss: kit, kitJs: ENHANCE_JS }).fullHtml;

test('the page check refuses purple in author styles but not the kit issue 122', () => {
  const kit = read(BUILT_CSS).trim();
  const spec = `${REPO}/tests/spec`;
  const body = compileMd(read(`${spec}/25-language-and-frontmatter.md`), '', { readLocalImage: localImageReader(spec) }).bodyHtml;
  const problems = checkPageHtml(assemblePage('Purple', body, kit), kit);
  assert.deepEqual(problems.filter(p => p.includes('purple')), ['purple colour in <style> (keep to the neutral palette): rebeccapurple']);
  const neutral = assemblePage('Neutral', body.replaceAll('rebeccapurple', '#202328'), kit);
  assert.deepEqual(checkPageHtml(neutral, kit), []);
});

const DARK_HIGHLIGHT_FAILURE = /^WCAG AAA contrast failure \[dark\]: --ink-primary \(#[0-9a-f]+\) on --mark-bg over --bg-[a-z]+ = [0-9.]+:1 \(< 7:1\)$/;
const isLightTabFailure = err => err.startsWith('WCAG AA contrast failure [light]: --accent (') && err.includes('on --accent-surface over');

test('wcag audit composites translucent backgrounds on every surface issue 122', () => {
  const built = read(BUILT_CSS);
  assert.deepEqual(auditWcagCss(built), []);
  const lightAt = indexIn(built, ':root[data-theme');
  const printAt = indexIn(built, '@media print');
  const glaringDarkHighlight = built.replace('--mark-bg:rgba(240,180,90,0.16)', '--mark-bg:rgba(240,180,90,.9)');
  const darkErrs = auditWcagCss(glaringDarkHighlight);
  assert.ok(darkErrs.length > 0);
  for (const err of darkErrs) assert.match(err, DARK_HIGHLIGHT_FAILURE);
  const strongLightTab = built.slice(0, lightAt) + built.slice(lightAt, printAt).replace('--accent-surface:rgba(15,92,192,0.1)', '--accent-surface:rgba(15,92,192,.7)') + built.slice(printAt);
  const lightErrs = auditWcagCss(strongLightTab);
  assert.ok(lightErrs.length > 0);
  assert.ok(lightErrs.some(isLightTabFailure), String(lightErrs));
  const noHighlight = built.replace('--mark-bg:rgba(240,180,90,0.16);', '');
  assert.ok(auditWcagCss(noHighlight).includes('WCAG audit [dark]: --mark-bg is missing or not an rgba() color'));
});

function hookProducers() {
  return [
    ...jsFilesIn('packages/cli/cli'),
    ...jsFilesIn('packages/cli/bin'),
    ...pageScriptFiles(),
    ...jsFilesIn('packages/cli/studio/js'),
    `${REPO}/packages/cli/studio/index.html`,
    `${REPO}/apps/web/sample.md`,
    ...mdFilesIn('apps/web/showcase'),
    ...mdFilesIn('docs'),
  ];
}

function emittedBy(text) {
  const variantPrefixes = new Set([...text.matchAll(new RegExp(String.raw`(?<!${PY_WORD})(dk-(?:${PY_WORD}|-)+-)(?:\{|\$\{)`, 'gu'))].map(m => m[1]));
  const prefixes = [...variantPrefixes];
  return name => new RegExp(`${escapeRegExp(name)}(?!${PY_WORD}|-)`, 'u').test(text) || prefixes.some(prefix => name.startsWith(prefix));
}

function kitCssHooks(css) {
  const hooks = new Set([...css.matchAll(new RegExp(String.raw`\.(dk-(?:${PY_WORD}|-)+)`, 'gu'))].map(m => m[1]));
  for (const m of css.matchAll(new RegExp(String.raw`\[(data-(?:${PY_WORD}|-)+)`, 'gu'))) hooks.add(m[1]);
  const defined = new Set([...css.matchAll(new RegExp(String.raw`(--(?:${PY_WORD}|-)+)\s*:`, 'gu'))].map(m => m[1]));
  for (const m of css.matchAll(new RegExp(String.raw`var\((--(?:${PY_WORD}|-)+)`, 'gu'))) if (!defined.has(m[1])) hooks.add(m[1]);
  return hooks;
}

test('every kit css hook is one something emits', () => {
  const css = read(SRC_CSS).replace(/\/\*[\s\S]*?\*\//g, '');
  const emitted = emittedBy(hookProducers().map(read).join('\n'));
  assert.deepEqual([...kitCssHooks(css)].sort().filter(hook => !emitted(hook)), [], 'packages/cli/src/kit.css styles hooks nothing emits');
  assert.doesNotMatch(css, /\.is-active\b/, 'the current tab is marked with aria-current');
  const readerFontScales = [...css.matchAll(/:root\[data-scale="(?:lg|xl)"\]\s*\{[^}]*font-size:\s*([0-9.]+%)/g)].map(m => m[1]);
  assert.deepEqual(readerFontScales, ['112.5%', '125%'], 'the reader font scales are 100% / 112.5% / 125%');
});

const PRODUCT_JS_DIRS = ['packages/cli/cli', 'packages/cli/bin', 'packages/cli/studio/js', 'packages/cli/src', 'packages/cli/assets'];

test('product keeps no leftovers of removed features issue 50', () => {
  const sources = PRODUCT_JS_DIRS.flatMap(jsFilesIn);
  assert.ok(sources.length > 20, sources.join(', '));
  const pkg = sources.map(read).join('\n');
  assert.ok(!pkg.includes('<span class="dk-balloon"'), 'reading time no longer strips a balloon span nothing emits');
  assert.ok(!pkg.includes('unsupported format'), 'export has no branch argparse makes unreachable');
  assert.ok(!pkg.includes('gloss_entries'));
  assert.doesNotMatch(pkg, /JS \(~[0-9.]+ KB/, "the page script's size is not claimed in a stale note");
  assert.equal(compileMd('word '.repeat(440)).readingMinutes.full, 2);
});

const OS_LIGHT_BLOCK = /@media \(prefers-color-scheme: light\) \{\s*:root:not\(\[data-theme\]\) \{([^}]+)\}\s*\}/;

test('os light scheme without a reader choice reuses the light block word for word and is audited issue 92', () => {
  const css = read(SRC_CSS);
  const screen = css.slice(0, indexIn(css, '@media print'));
  const light = screen.match(/:root\[data-theme="light"\]\s*\{([^}]+)\}/);
  const osLight = screen.match(OS_LIGHT_BLOCK);
  assert.ok(light);
  assert.ok(osLight, 'packages/cli/src/kit.css needs @media (prefers-color-scheme: light) { :root:not([data-theme]) {...} }');
  assert.deepEqual(pySplit(osLight[1]), pySplit(light[1]));
  assert.ok(osLight[1].includes('color-scheme: light'));
  const built = read(BUILT_CSS);
  assert.deepEqual(auditWcagCss(built), []);
  const osAt = indexIn(built, '@media (prefers-color-scheme:light)');
  const errs = auditWcagCss(replaceAfter(built, osAt, '--ink-muted:', '--ink-muted:#bbbbbb;--x:'));
  assert.ok(errs.length > 0);
  for (const err of errs) assert.ok(err.includes('WCAG AA contrast failure [light (OS)]: --ink-muted'), err);
  const gone = replaceAfter(built, osAt, ':root:not([data-theme])', ':root:not([data-x])');
  assert.ok(auditWcagCss(gone).includes('WCAG audit: no light theme for prefers-color-scheme: light (:root:not([data-theme]))'));
});

test('spacing tokens are multiples of 4px in rem', () => {
  const tokens = [...read(SRC_CSS).matchAll(/(--s-\d+)\s*:\s*([0-9.]+)rem/g)];
  assert.ok(tokens.length >= 8);
  for (const [, name, val] of tokens) {
    const px = parseFloat(val) * 16.0;
    assert.ok(Math.abs(px % 4.0) < 5e-8, `${name} (${val}rem = ${px}px) is not a multiple of 4px`);
  }
});

test('typography optical and motion rules', () => {
  const css = read(SRC_CSS);
  const tFast = css.match(/--t-fast\s*:\s*(\d+)ms/);
  assert.ok(tFast, 'missing --t-fast motion token');
  assert.ok(parseInt(tFast[1], 10) > 0);
  assert.ok(parseInt(tFast[1], 10) <= 300);
  assert.match(css, /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/);
  const h1Block = css.match(/\.dk-header h1,\s*\.dk-main h1\s*\{([^}]+)\}/);
  assert.ok(h1Block, 'missing .dk-header h1, .dk-main h1 rule in packages/cli/src/kit.css');
  assert.match(h1Block[1], /margin-inline-start\s*:\s*-[0-9.]+em/, 'optical h1 alignment');
  assert.ok(css.includes('font-feature-settings: "palt" 1'));
  const codeBlock = css.match(/\.dk-main code\s*\{([^}]+)\}/);
  assert.ok(codeBlock);
  assert.ok(!codeBlock[1].includes('var(--accent)'), 'inline code must not use --accent');
});

test('minifier preserves critical selectors', () => {
  const css = read(BUILT_CSS);
  assert.ok(css.includes('.dk-main :is(h2,h3):hover'));
  assert.ok(css.includes('.dk-main a:not(.dk-btn,.dk-tab,.dk-card,.dk-anchor)'));
  assert.ok(css.includes('.dk-main h3:not(.dk-card-title)'), 'card titles must not inherit the h3 top margin');
  assert.ok(!css.includes('order:-1'), 'the mobile TOC must follow the header');
  assert.ok(css.includes('"header" "toc" "main"'));
});

function declarations(css, selector) {
  const blocks = [...css.matchAll(new RegExp(String.raw`^${escapeRegExp(selector)}\s*\{([^}]*)\}`, 'gm'))].map(m => m[1]);
  assert.ok(blocks.length > 0, `missing ${selector} rule in packages/cli/src/kit.css`);
  return Object.fromEntries([...blocks.join('').matchAll(/([\p{L}\p{N}_-]+)\s*:\s*([^;]+);/gu)].map(m => [m[1], m[2]]));
}

test('long toc entries wrap inside the column at every reader size issue 130', () => {
  const css = read(SRC_CSS);
  assert.equal(declarations(css, '.dk-toc')['overflow-wrap'], 'anywhere', 'a long URL or ID in a heading must break inside the TOC column, not run past it');
  assert.equal(declarations(css, '.dk-toc ol')['grid-template-columns'], 'minmax(0, 1fr)', "one long entry must not widen the TOC list's track past the column");
  const tocRules = [...css.matchAll(/^([^{}\n]*\.dk-toc[^{}]*)\{([^}]*)\}/gm)];
  assert.ok(tocRules.length > 0);
  for (const [, selector, body] of tocRules) assert.doesNotMatch(body, /white-space\s*:\s*nowrap|text-overflow/, `${selector.trim()} must let entries wrap`);
  assert.match(css, /--toc-width\s*:\s*[0-9.]+rem;/, 'the TOC column scales with the reader size (A / A+ / A++)');
});

test('inline code in a table keeps its tokens whole and a table too wide for them scrolls issue 142', () => {
  const css = read(SRC_CSS);
  assert.equal(declarations(css, '.dk-table-code')['table-layout'], 'auto', 'a table with inline code never squeezes a column below its longest token');
  assert.equal(declarations(css, '.dk-main :is(th, td) code')['overflow-wrap'], 'normal', 'code in a cell breaks at spaces and <wbr>, never inside a word');
  assert.equal(declarations(css, '.dk-table-wrap')['overflow-x'], 'auto', 'a table wider than the page scrolls in its wrapper');
  assert.ok(css.indexOf('.dk-table-code {') > css.indexOf('.dk-table-prose {'), '.dk-table-code overrides the fixed layout of .dk-table-prose');
});

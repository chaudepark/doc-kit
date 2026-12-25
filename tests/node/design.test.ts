import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'vitest';
import { compileMd, pageAroundFragment } from '../../packages/cli/studio/js/compiler.ts';
import { checkPageHtml } from '../../packages/cli/cli/check.ts';
import { purpleColors } from '../../packages/cli/cli/colors.ts';
import { minifyCss } from '../../packages/cli/cli/css.ts';
import { auditWcagCss } from '../../packages/cli/cli/wcag.ts';
import { ENHANCE_JS, localImageReader } from '../../packages/cli/cli/page.ts';
import { type DeclarationPair, declarationList, declarations, everyDeclaration, stylesheet, topLevelSelectors } from './css-ast.ts';
import { pageScriptFiles } from './page-script.ts';
import { REPO } from './run.ts';

const SRC_CSS = `${REPO}/packages/cli/src/kit.css`;
const BUILT_CSS = `${REPO}/packages/cli/assets/kit.css`;
const read = (file: string): string => fs.readFileSync(file, 'utf-8');
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const jsFilesIn = (dir: string): string[] => fs.readdirSync(`${REPO}/${dir}`).filter(name => /\.[jt]s$/.test(name)).sort().map(name => `${REPO}/${dir}/${name}`);
const mdFilesIn = (dir: string): string[] => fs.readdirSync(`${REPO}/${dir}`).filter(name => name.endsWith('.md')).sort().map(name => `${REPO}/${dir}/${name}`);
function indexIn(text: string, needle: string): number {
  const position = text.indexOf(needle);
  assert.ok(position >= 0, `missing ${needle}`);
  return position;
}
const PY_WORD = String.raw`[\p{L}\p{N}_]`;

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
const hexTokens = (list: readonly DeclarationPair[]): Record<string, string> => Object.fromEntries(list.filter(([name, value]) => name.startsWith('--') && /^#(?:[0-9a-fA-F]{3}){1,2}$/.test(value)));
const missingTokens = (tokens: Readonly<Record<string, string>>): string[] => REQUIRED_WCAG_TOKENS.filter(name => !Object.hasOwn(tokens, name));

interface Replacement {
  readonly position: number;
  readonly from: string;
  readonly target: string;
}

const replaceAfter = (css: string, { position, from, target }: Replacement): string => css.slice(0, position) + css.slice(position).replace(from, target);

function lowContrastCases(built: string): (readonly [string, string, string])[] {
  const lightAt = indexIn(built, ':root[data-theme');
  const printAt = indexIn(built, '@media print');
  return [
    ['dark', built.replace('--ink-primary:#f4f6f9', '--ink-primary:#555555'), '[dark]: --ink-primary'],
    ['light', replaceAfter(built, { position: lightAt, from: '--ink-muted:', target: '--ink-muted:#aaaaaa;--x:' }), '[light]: --ink-muted'],
    ['status', replaceAfter(built, { position: lightAt, from: '--status-warn:#9a5b00', target: '--status-warn:#c08a30' }), '[light]: --status-warn'],
    ['hover', built.replace('--accent-hover:#96caff', '--accent-hover:#3a4a60'), '[dark]: --accent-hover'],
    ['print', replaceAfter(built, { position: printAt, from: '--ink-muted:', target: '--ink-muted:#bbbbbb;--x:' }), '[print]: --ink-muted'],
  ];
}

function assertEveryErrorNames(label: string, errors: readonly string[], failingToken: string): void {
  assert.ok(errors.length > 0, label);
  for (const error of errors) assert.match(error, new RegExp(`WCAG AA+ contrast failure ${escapeRegExp(failingToken)}`));
}

function assertTheSourceHasEveryTokenAndPasses(): void {
  const css = read(SRC_CSS);
  assert.deepEqual(missingTokens(hexTokens(declarationList(css, ':root'))), [], 'missing required dark WCAG tokens in packages/cli/src/kit.css');
  assert.deepEqual(missingTokens(hexTokens(declarationList(css, ':root[data-theme="light"]'))), [], 'missing required light WCAG tokens in packages/cli/src/kit.css');
  const errors = auditWcagCss(css);
  assert.deepEqual(errors, [], `WCAG AA contrast errors: ${errors.join(',')}`);
}

test('wcag aa contrast all pairs', () => {
  assertTheSourceHasEveryTokenAndPasses();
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
  assert.deepEqual(purpleColors('.x { color: rgb(4px 1 2); filter: blur(4px); background: oklch(1q 0.2 300); }'), [], 'a colour the reader cannot read is no colour, not a crash');
});

const assemblePage = (title: string, body: string, kit: string): string => pageAroundFragment(body, { title, lang: 'en' }, { kitCss: kit, kitJs: ENHANCE_JS }).fullHtml;

test('the page check refuses purple in author styles but not the kit issue 122', () => {
  const kit = read(BUILT_CSS).trim();
  const spec = `${REPO}/tests/spec`;
  const body = compileMd(read(`${spec}/25-language-and-frontmatter.md`), '', { readLocalImage: localImageReader(spec) }).bodyHtml;
  const problems = checkPageHtml(assemblePage('Purple', body, kit), kit);
  assert.deepEqual(problems.filter(problem => problem.includes('purple')), ['purple colour in <style> (keep to the neutral palette): rebeccapurple']);
  const neutral = assemblePage('Neutral', body.replaceAll('rebeccapurple', '#202328'), kit);
  assert.deepEqual(checkPageHtml(neutral, kit), []);
});

const DARK_HIGHLIGHT_FAILURE = /^WCAG AAA contrast failure \[dark\]: --ink-primary \(#[0-9a-f]+\) on --mark-bg over --bg-[a-z]+ = [0-9.]+:1 \(< 7:1\)$/;
const isLightTabFailure = (error: string): boolean => error.startsWith('WCAG AA contrast failure [light]: --accent (') && error.includes('on --accent-surface over');

function assertAGlaringDarkHighlightFails(built: string): void {
  const glaringDarkHighlight = built.replace('--mark-bg:rgba(240,180,90,0.16)', '--mark-bg:rgba(240,180,90,.9)');
  const darkErrors = auditWcagCss(glaringDarkHighlight);
  assert.ok(darkErrors.length > 0);
  for (const error of darkErrors) assert.match(error, DARK_HIGHLIGHT_FAILURE);
}

function assertAStrongLightTabFails(built: string): void {
  const lightAt = indexIn(built, ':root[data-theme');
  const printAt = indexIn(built, '@media print');
  const strongLightTab = built.slice(0, lightAt) + built.slice(lightAt, printAt).replace('--accent-surface:rgba(15,92,192,0.1)', '--accent-surface:rgba(15,92,192,.7)') + built.slice(printAt);
  const lightErrors = auditWcagCss(strongLightTab);
  assert.ok(lightErrors.length > 0);
  assert.ok(lightErrors.some(isLightTabFailure), String(lightErrors));
}

test('wcag audit composites translucent backgrounds on every surface issue 122', () => {
  const built = read(BUILT_CSS);
  assert.deepEqual(auditWcagCss(built), []);
  assertAGlaringDarkHighlightFails(built);
  assertAStrongLightTabFails(built);
  const noHighlight = built.replace('--mark-bg:rgba(240,180,90,0.16);', '');
  assert.ok(auditWcagCss(noHighlight).includes('WCAG audit [dark]: --mark-bg is missing or not an rgba() color'));
});

function hookProducers(): string[] {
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

const firstGroups = (text: string, pattern: RegExp): string[] => [...text.matchAll(pattern)].map(([, group = '']) => group);

function emittedBy(text: string): (name: string) => boolean {
  const variantPrefixes = new Set(firstGroups(text, new RegExp(String.raw`(?<!${PY_WORD})(dk-(?:${PY_WORD}|-)+-)(?:\{|\$\{)`, 'gu')));
  const prefixes = [...variantPrefixes];
  return name => new RegExp(`${escapeRegExp(name)}(?!${PY_WORD}|-)`, 'u').test(text) || prefixes.some(prefix => name.startsWith(prefix));
}

function kitCssHooks(css: string): Set<string> {
  const hooks = new Set(firstGroups(css, new RegExp(String.raw`\.(dk-(?:${PY_WORD}|-)+)`, 'gu')));
  for (const attribute of firstGroups(css, new RegExp(String.raw`\[(data-(?:${PY_WORD}|-)+)`, 'gu'))) hooks.add(attribute);
  const defined = new Set(firstGroups(css, new RegExp(String.raw`(--(?:${PY_WORD}|-)+)\s*:`, 'gu')));
  for (const property of firstGroups(css, new RegExp(String.raw`var\((--(?:${PY_WORD}|-)+)`, 'gu'))) if (!defined.has(property)) hooks.add(property);
  return hooks;
}

test('every kit css hook is one something emits', () => {
  const css = read(SRC_CSS).replace(/\/\*[\s\S]*?\*\//g, '');
  const emitted = emittedBy(hookProducers().map(read).join('\n'));
  assert.deepEqual([...kitCssHooks(css)].sort().filter(hook => !emitted(hook)), [], 'packages/cli/src/kit.css styles hooks nothing emits');
  const readerFontScales = ['lg', 'xl', 'xxl'].map(scale => declarations(read(SRC_CSS), `:root[data-scale="${scale}"]`)['font-size']);
  assert.deepEqual(readerFontScales, ['115%', '130%', '150%'], 'the reader font scales are 100% / 115% / 130% / 150%');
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

function assertTheOsLightBlockRepeatsTheLightBlock(): void {
  const css = read(SRC_CSS);
  const light = declarationList(css, ':root[data-theme="light"]');
  const osLight = declarationList(css, ':root:not([data-theme])', '@media (prefers-color-scheme: light)');
  assert.deepEqual(osLight, light, 'the OS light block repeats the light block, declaration for declaration');
  assert.ok(osLight.some(([name, value]) => name === 'color-scheme' && value === 'light'));
}

test('os light scheme without a reader choice reuses the light block word for word and is audited issue 92', () => {
  assertTheOsLightBlockRepeatsTheLightBlock();
  const built = read(BUILT_CSS);
  assert.deepEqual(auditWcagCss(built), []);
  const osAt = indexIn(built, '@media (prefers-color-scheme:light)');
  const errors = auditWcagCss(replaceAfter(built, { position: osAt, from: '--ink-muted:', target: '--ink-muted:#bbbbbb;--x:' }));
  assert.ok(errors.length > 0);
  for (const error of errors) assert.ok(error.includes('WCAG AA contrast failure [light (OS)]: --ink-muted'), error);
  const gone = replaceAfter(built, { position: osAt, from: ':root:not([data-theme])', target: ':root:not([data-x])' });
  assert.ok(auditWcagCss(gone).includes('WCAG audit: no light theme for prefers-color-scheme: light (:root:not([data-theme]))'));
});

test('spacing tokens are multiples of 4px in rem', () => {
  const tokens = everyDeclaration(read(SRC_CSS)).filter(([name]) => /^--s-\d+$/.test(name));
  assert.ok(tokens.length >= 8);
  for (const [name, value] of tokens) {
    assert.match(value, /^[0-9.]+rem$/, `${name} is in rem`);
    const pixels = parseFloat(value) * 16.0;
    assert.ok(Math.abs(pixels % 4.0) < 5e-8, `${name} (${value}rem = ${pixels}px) is not a multiple of 4px`);
  }
});

function assertAShortMotionTokenAndReducedMotion(css: string): void {
  const tFast = /^(\d+)ms$/.exec(declarations(css, ':root')['--t-fast'] ?? '');
  assert.ok(tFast, 'missing --t-fast motion token');
  assert.ok(parseInt(tFast[1] ?? '', 10) > 0);
  assert.ok(parseInt(tFast[1] ?? '', 10) <= 300);
  const media: string[] = [];
  stylesheet(css).walkAtRules('media', rule => {
    media.push(rule.params.replace(/\s+/g, ''));
  });
  assert.ok(media.includes('(prefers-reduced-motion:reduce)'));
}

test('typography optical and motion rules', () => {
  const css = read(SRC_CSS);
  assertAShortMotionTokenAndReducedMotion(css);
  assert.match(declarations(css, '.dk-header h1, .dk-main h1')['margin-inline-start'] ?? '', /^-[0-9.]+em$/, 'optical h1 alignment');
  assert.ok(everyDeclaration(css).some(([name, value]) => name === 'font-feature-settings' && value === '"palt" 1'));
  assert.ok(!Object.values(declarations(css, '.dk-main code')).some(value => value.includes('var(--accent)')), 'inline code must not use --accent');
});

test('minifier preserves critical selectors', () => {
  const css = read(BUILT_CSS);
  assert.ok(css.includes('.dk-main :is(h2,h3):hover'));
  assert.ok(css.includes('.dk-main a:not(.dk-btn,.dk-tab,.dk-card,.dk-anchor)'));
  assert.ok(css.includes('.dk-main h3:not(.dk-card-title)'), 'card titles must not inherit the h3 top margin');
  assert.ok(css.includes('"header" "toc" "main"'));
});

test('long toc entries wrap inside the column at every reader size issue 130', () => {
  const css = read(SRC_CSS);
  assert.equal(declarations(css, '.dk-toc')['overflow-wrap'], 'anywhere', 'a long URL or ID in a heading must break inside the TOC column, not run past it');
  assert.equal(declarations(css, '.dk-toc ol')['grid-template-columns'], 'minmax(0, 1fr)', "one long entry must not widen the TOC list's track past the column");
  assert.match(declarations(css, ':root')['--toc-width'] ?? '', /^[0-9.]+rem$/, 'the TOC column scales with the reader size (A / A+ / A++ / A+++)');
});

test('inline code in a table keeps its tokens whole and a table too wide for them scrolls issue 142', () => {
  const css = read(SRC_CSS);
  assert.equal(declarations(css, '.dk-table-code')['table-layout'], 'auto', 'a table with inline code never squeezes a column below its longest token');
  assert.equal(declarations(css, '.dk-main :is(th, td) code')['overflow-wrap'], 'normal', 'code in a cell breaks at spaces and <wbr>, never inside a word');
  assert.equal(declarations(css, '.dk-table-wrap')['overflow-x'], 'auto', 'a table wider than the page scrolls in its wrapper');
  const selectors = topLevelSelectors(css);
  assert.ok(selectors.includes('.dk-table-prose') && selectors.indexOf('.dk-table-code') > selectors.indexOf('.dk-table-prose'), '.dk-table-code overrides the fixed layout of .dk-table-prose');
});

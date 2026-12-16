import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { test } from 'vitest';
import { contrastRatio } from '../../packages/cli/cli/colors.ts';
import { SITE_SCRIPTS, siteScript } from '../../scripts/build-site.ts';
import { declarationList } from './css-ast.ts';
import { REPO } from './run.ts';

const WEB = `${REPO}/apps/web`;
const read = file => fs.readFileSync(file, 'utf-8');
const TIDES = `${WEB}/tides.css`;
const TOKEN_USERS = [...fs.globSync('**/*.ts', { cwd: WEB }).sort(), 'index.html'];
const SEA_JS = siteScript('tides-sea');
const CORE_PALETTE = {
  '--tide-abyss': '#071226',
  '--tide-deep': '#14305f',
  '--tide-blue': '#4a8bd6',
  '--tide-shallow': '#8dbbe8',
  '--tide-cream': '#f2ead6',
};
const TIDE_TOKEN_NAME = /--tide-[\w-]+/g;

const RAW_COLOR = /(?<![\w&])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/g;
const DARK_BLOCK = ':root';
const LIGHT_BLOCK = ':root[data-theme="light"]';
const VAR_REFERENCE = /var\((--[\w-]+)\)/g;
const HEX = /^#([0-9a-fA-F]{6})$/;
const ALPHA_MIX = /^color-mix\(in srgb,\s*(#[0-9a-fA-F]{6})\s+([\d.]+)%,\s*transparent\)$/;

const INKS = ['--ink', '--ink-body', '--ink-muted'];
const SURFACES = ['--bg', '--bg-elev', '--bg-card', '--bg-subtle'];
const AA = 4.5;
const NON_TEXT = 3;
const HERO_SKIES = ['--hero-bg', '--hero-sky'];
const HERO_INKS = ['--hero-ink', '--hero-ink-strong', '--hero-ink-soft', '--hero-badge-ink'];
const TEXT_TOKENS = [...INKS, '--accent', '--accent-hover'];
const CONTRAST_PAIRS = [
  ...INKS.flatMap(ink => SURFACES.map(surface => [ink, surface, AA])),
  ['--accent', '--bg', AA],
  ['--accent', '--bg-card', AA],
  ['--accent-hover', '--bg', AA],
  ['--accent-hover', '--bg-card', AA],
  ['--accent-ink', '--accent', AA],
  ['--accent-ink', '--accent-hover', AA],
  ['--border-strong', '--bg', NON_TEXT],
  ...HERO_INKS.flatMap(ink => HERO_SKIES.map(sky => [ink, sky, AA])),
  ['--hero-cta-ink', '--hero-cta', AA],
  ['--hero-cta-ink', '--hero-cta-hover', AA],
];

const themeBlock = (css, selector) => new Map(declarationList(css, selector).filter(([name]) => name.startsWith('--')));

function themes() {
  const css = read(TIDES);
  const dark = themeBlock(css, DARK_BLOCK);
  const light = new Map([...dark, ...themeBlock(css, LIGHT_BLOCK)]);
  return { dark, light };
}

function resolve(tokens, name, seen = new Set()) {
  assert.ok(tokens.has(name), `${name} is not defined in tides.css`);
  assert.ok(!seen.has(name), `${name} refers to itself`);
  const next = new Set([...seen, name]);
  return tokens.get(name).replace(VAR_REFERENCE, (_, inner) => resolve(tokens, inner, next));
}

const channels = hex => [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16));
const hexOf = rgb => `#${rgb.map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('')}`;

function opaqueOver(value, backgroundHex) {
  if (HEX.test(value)) return value;
  const mix = ALPHA_MIX.exec(value);
  if (!mix) return null;
  const alpha = Number(mix[2]) / 100;
  const under = channels(backgroundHex);
  return hexOf(channels(mix[1]).map((top, index) => alpha * top + (1 - alpha) * under[index]));
}

function contrastOf(tokens, [foreground, background, minimum]) {
  const backgroundHex = resolve(tokens, background);
  assert.match(backgroundHex, HEX, `${background} must resolve to an opaque #rrggbb colour, got ${backgroundHex}`);
  const foregroundHex = opaqueOver(resolve(tokens, foreground), backgroundHex);
  assert.ok(foregroundHex, `${foreground} must resolve to #rrggbb or color-mix(in srgb, #rrggbb N%, transparent)`);
  return { pair: `${foreground} on ${background}`, ratio: contrastRatio(foregroundHex, backgroundHex), minimum };
}

const rawColorsOnLine = (line, index) => [...line.matchAll(RAW_COLOR)].map(([found]) => `${index + 1}: ${found}`);
const rawColorsIn = name => read(`${WEB}/${name}`).split('\n').flatMap(rawColorsOnLine).map(where => `apps/web/${name}:${where}`);
const tokensUsedIn = name => [...read(`${WEB}/${name}`).matchAll(VAR_REFERENCE)].map(([, token]) => token);
const describeFailure = theme => ({ pair, ratio, minimum }) => `${theme}: ${pair} is ${ratio.toFixed(2)}:1, needs ${minimum}:1`;

function contrastFailures([theme, tokens]) {
  const results = CONTRAST_PAIRS.map(pair => contrastOf(tokens, pair));
  return results.filter(({ ratio, minimum }) => ratio < minimum).map(describeFailure(theme));
}

test('the website takes every colour from tides css', () => {
  const offenders = TOKEN_USERS.flatMap(rawColorsIn);
  assert.deepEqual(offenders, [], 'colours live in apps/web/tides.css; use a token there (stylelint holds site.css: make lint-css)');
});

test('every token the website uses is defined in tides css', () => {
  const { dark } = themes();
  const used = new Set(TOKEN_USERS.flatMap(tokensUsedIn));
  assert.deepEqual([...used].filter(token => !dark.has(token)).sort(), []);
});

test('tides css is loaded before site css and shipped by make site', () => {
  const html = read(`${WEB}/index.html`);
  const tides = html.indexOf('<link rel="stylesheet" href="tides.css">');
  const site = html.indexOf('<link rel="stylesheet" href="site.css">');
  assert.ok(tides >= 0 && site > tides, 'index.html links tides.css before site.css');
  const recipe = /^site:.*(?:\n\t.*)+/m.exec(read(`${REPO}/Makefile`))[0];
  assert.match(recipe, /cp [^\n]*\$\(WEB\)\/tides\.css[^\n]* _site\//, 'make site copies tides.css into _site/');
});

test('the hero sea script is loaded by index html and shipped by make site next to site js', () => {
  const html = read(`${WEB}/index.html`);
  assert.ok(html.includes('<script src="tides-sea.js"></script>'), 'index.html loads tides-sea.js');
  const recipe = /^site:.*(?:\n\t.*)+/m.exec(read(`${REPO}/Makefile`))[0];
  assert.match(recipe, /^\t\$\(NODE\) [^\n]*scripts\/build-site\.ts _site$/m, 'make site builds the website scripts into _site/');
  assert.deepEqual(SITE_SCRIPTS, ['site', 'tides-sea'], 'make site builds tides-sea.js next to site.js');
});

test('make site joins each website script and the modules it imports into one classic script index html loads', () => {
  const html = read(`${WEB}/index.html`);
  for (const entry of SITE_SCRIPTS) {
    const script = siteScript(entry);
    assert.ok(html.includes(`<script src="${entry}.js"></script>`), `index.html loads ${entry}.js`);
    assert.doesNotMatch(script, /^\s*(?:import|export)\b/m, `${entry}.js keeps no import or export`);
    assert.doesNotThrow(() => new vm.Script(script, { filename: `${entry}.js` }), `${entry}.js parses as a classic script`);
  }
});

test('the hero sea canvas is decoration that takes no focus and no pointer', () => {
  const html = read(`${WEB}/index.html`);
  const canvases = html.match(/<canvas\b[^>]*>/g) ?? [];
  assert.deepEqual(canvases, ['<canvas class="hero-sea" aria-hidden="true">']);
  assert.match(read(`${WEB}/site.css`), /\.hero-sea\s*\{[^}]*pointer-events:\s*none;/);
});

test('the hero keeps the english tides tagline in both languages', () => {
  const html = read(`${WEB}/index.html`);
  assert.match(html, /<p class="hero-tagline" lang="en">documents come in like tides<\/p>/);
  assert.doesNotMatch(html, /class="hero-tagline"[^>]*data-(?:ja|en)=/, 'the language toggle must not rewrite the tagline');
});

test('every tides token the hero sea reads is defined in tides css', () => {
  const { dark } = themes();
  const readBySea = [...new Set(SEA_JS.match(TIDE_TOKEN_NAME) ?? [])].sort();
  assert.deepEqual(readBySea.filter(token => !dark.has(token)), [], 'tides-sea.js reads a --tide-* token tides.css does not define');
  assert.deepEqual(readBySea, Object.keys(CORE_PALETTE).sort(), 'the shader ramp is the five core tides colours');
});

test('tides is the muted blue navy and cream palette', () => {
  const { dark } = themes();
  assert.deepEqual(Object.keys(CORE_PALETTE).map(name => [name, dark.get(name)]), Object.entries(CORE_PALETTE));
  assert.equal(resolve(dark, '--accent'), CORE_PALETTE['--tide-shallow']);
  assert.equal(resolve(themes().light, '--accent'), CORE_PALETTE['--tide-deep']);
});

test('tide blue is never text on the light theme', () => {
  const { light } = themes();
  const blue = CORE_PALETTE['--tide-blue'];
  assert.deepEqual(TEXT_TOKENS.filter(token => resolve(light, token).includes(blue)), []);
});

test('the hero is the same dark sea in both themes', () => {
  const light = themeBlock(read(TIDES), LIGHT_BLOCK);
  assert.deepEqual([...light.keys()].filter(name => name.startsWith('--hero-')), [], 'hero tokens are shared, not themed');
});

test('tides passes wcag aa contrast in both themes', () => {
  assert.deepEqual(Object.entries(themes()).flatMap(contrastFailures), []);
});

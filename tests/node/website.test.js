import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { contrastRatio } from '../../packages/cli/cli/css.js';
import { REPO } from './run.js';

const WEB = `${REPO}/apps/web`;
const read = file => fs.readFileSync(file, 'utf-8');
const TIDES = `${WEB}/tides.css`;
const TOKEN_USERS = ['site.css', 'site.js', 'index.html'];

const RAW_COLOR = /(?<![\w&])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/g;
const DARK_BLOCK = /(?<![\w\]-]):root\s*\{([^}]*)\}/;
const LIGHT_BLOCK = /:root\[data-theme="light"\]\s*\{([^}]*)\}/;
const DECLARATION = /(--[\w-]+)\s*:\s*([^;]+);/g;
const VAR_REFERENCE = /var\((--[\w-]+)\)/g;
const HEX = /^#([0-9a-fA-F]{6})$/;
const ALPHA_MIX = /^color-mix\(in srgb,\s*(#[0-9a-fA-F]{6})\s+([\d.]+)%,\s*transparent\)$/;

const INKS = ['--ink', '--ink-body', '--ink-muted'];
const SURFACES = ['--bg', '--bg-elev', '--bg-card', '--bg-subtle'];
const AA = 4.5;
const NON_TEXT = 3;
const CONTRAST_PAIRS = [
  ...INKS.flatMap(ink => SURFACES.map(surface => [ink, surface, AA])),
  ['--accent', '--bg', AA],
  ['--accent', '--bg-card', AA],
  ['--accent-ink', '--accent', AA],
  ['--border-strong', '--bg', NON_TEXT],
];

const declarations = block => new Map([...block.matchAll(DECLARATION)].map(([, name, value]) => [name, value.trim()]));

function themeBlock(css, pattern, theme) {
  const match = pattern.exec(css);
  assert.ok(match, `tides.css has no ${theme} theme block`);
  return declarations(match[1]);
}

function themes() {
  const css = read(TIDES);
  const dark = themeBlock(css, DARK_BLOCK, 'dark');
  const light = new Map([...dark, ...themeBlock(css, LIGHT_BLOCK, 'light')]);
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
  assert.deepEqual(offenders, [], 'colours live in apps/web/tides.css; use a token there');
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

test('tides passes wcag aa contrast in both themes', () => {
  assert.deepEqual(Object.entries(themes()).flatMap(contrastFailures), []);
});

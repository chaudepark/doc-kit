import fs from 'node:fs';
import { isCommentNode, isFunctionNode, isSimpleBlockNode, isTokenNode, parseListOfComponentValues, walk } from '../vendor/css-parser-algorithms/index.js';
import { TokenType, tokenize } from '../vendor/css-tokenizer/index.js';
import { blend, colorsNamed, converter, modeHsl, modeLrgb, modeOklab, modeOklch, modeRgb, parse, useMode, wcagContrast } from '../vendor/culori/index.js';
import { fail, readText } from './io.ts';
import { cliText } from './lang.ts';

for (const mode of [modeRgb, modeLrgb, modeHsl, modeOklab, modeOklch]) useMode(mode);
const toOklch = converter('oklch');
const COLOR_FUNCTIONS = new Set(['rgb', 'rgba', 'hsl', 'hsla', 'oklab', 'oklch', 'color']);

function readColor(text) {
  try {
    return parse(text);
  } catch {
    return undefined;
  }
}

const PARSED_STYLESHEETS_KEPT = 8;
const parsedStylesheets = new Map();

function stylesheetOf(css) {
  const parsed = parsedStylesheets.get(css);
  if (parsed) return parsed;
  const tokens = tokenize({ css });
  const nodes = parseListOfComponentValues(tokens);
  const sheet = { tokens: tokens.filter(token => token[0] !== TokenType.EOF), nodes, contents: blockContents(nodes) };
  if (parsedStylesheets.size >= PARSED_STYLESHEETS_KEPT) parsedStylesheets.delete(parsedStylesheets.keys().next().value);
  parsedStylesheets.set(css, sheet);
  return sheet;
}

const cssTokens = css => stylesheetOf(css).tokens;
const isTokenOf = (node, type) => isTokenNode(node) && node.value[0] === type;
const isRuleBlock = node => isSimpleBlockNode(node) && node.startToken[0] === TokenType.OpenCurly;
const cssText = nodes => nodes.filter(node => !isCommentNode(node)).join('').trim();

const NO_SPACE_AROUND = new Set([TokenType.OpenCurly, TokenType.CloseCurly, TokenType.Semicolon, TokenType.Comma]);
const NO_SPACE_AROUND_DELIMS = new Set(['>', '~']);
const MEDIA_QUERY_KEYWORDS = new Set(['and', 'or', 'not']);

const takesNoSpaceNextToIt = token => token === undefined || NO_SPACE_AROUND.has(token[0]) || (token[0] === TokenType.Delim && NO_SPACE_AROUND_DELIMS.has(token[4].value));

function isDroppedSpace(token, previous, next) {
  if (token[0] !== TokenType.Whitespace) return false;
  return previous === undefined || previous[0] === TokenType.Colon || takesNoSpaceNextToIt(previous) || takesNoSpaceNextToIt(next);
}

const isMediaQueryKeywordBeforeParen = (token, previous) => token[0] === TokenType.Function && MEDIA_QUERY_KEYWORDS.has(token[4].value) && previous?.[0] !== TokenType.Colon;

function minifiedToken(token, previous, next) {
  if (token[0] === TokenType.Whitespace) return ' ';
  if (token[0] === TokenType.Semicolon && next?.[0] === TokenType.CloseCurly) return '';
  return isMediaQueryKeywordBeforeParen(token, previous) ? `${token[4].value} (` : token[1];
}

export function minifyCss(css) {
  const withoutComments = cssTokens(css).filter(token => token[0] !== TokenType.Comment);
  const spaced = withoutComments.filter((token, index) => !(token[0] === TokenType.Whitespace && withoutComments[index + 1]?.[0] === TokenType.Whitespace));
  const tokens = spaced.filter((token, index) => !isDroppedSpace(token, spaced[index - 1], spaced[index + 1]));
  return tokens
    .map((token, index) => minifiedToken(token, tokens[index - 1], tokens[index + 1]))
    .join('')
    .trim();
}

const KIT_CSS_URL = new URL('../assets/kit.css', import.meta.url);
const SRC_CSS_URL = new URL('../src/kit.css', import.meta.url);

export function loadKitCss() {
  if (fs.existsSync(KIT_CSS_URL)) return readText(KIT_CSS_URL).trim();
  if (fs.existsSync(SRC_CSS_URL)) return minifyCss(readText(SRC_CSS_URL));
  throw fail(cliText('cli.css.kitMissing'));
}

function declarationOf(nodes) {
  const colon = nodes.findIndex(node => isTokenOf(node, TokenType.Colon));
  if (colon < 1) return null;
  return { property: cssText(nodes.slice(0, colon)), value: nodes.slice(colon + 1) };
}

function nestedRules(prelude, block, atRules) {
  if (prelude.startsWith('@')) return blockContents(block.value, [...atRules, prelude]).rules;
  return [{ atRules, prelude, ...blockContents(block.value, atRules) }];
}

function blockContents(nodes, atRules = []) {
  const declarations = [];
  const rules = [];
  let pending = [];
  for (const node of nodes) {
    if (isRuleBlock(node)) rules.push(...nestedRules(cssText(pending), node, atRules));
    if (isTokenOf(node, TokenType.Semicolon)) declarations.push(declarationOf(pending));
    if (isRuleBlock(node) || isTokenOf(node, TokenType.Semicolon)) pending = [];
    else pending.push(node);
  }
  return { declarations: [...declarations, declarationOf(pending)].filter(Boolean), rules };
}

const everyRule = ({ rules }) => rules.flatMap(rule => [rule, ...everyRule(rule)]);

const styleRules = css => everyRule(stylesheetOf(css).contents);

function everyDeclarationValue(css) {
  const top = stylesheetOf(css).contents;
  return [top, ...everyRule(top)].flatMap(({ declarations }) => declarations.flatMap(({ value }) => value));
}

const firstStringIn = nodes => nodes.find(node => isTokenOf(node, TokenType.String))?.value[4].value ?? '';

export function cssUrls(css) {
  const urls = [];
  walk(stylesheetOf(css).nodes, ({ node }) => {
    if (isTokenOf(node, TokenType.URL)) urls.push(node.value[4].value);
    if (isFunctionNode(node) && node.getName().toLowerCase() === 'url') urls.push(firstStringIn(node.value));
  });
  return urls;
}

export const importsAStylesheet = css => cssTokens(css).some(token => token[0] === TokenType.AtKeyword && token[4].value.toLowerCase() === 'import');

export function contrastRatio(foreground, background) {
  const [front, back] = [readColor(foreground ?? ''), readColor(background ?? '')];
  if (front === undefined || back === undefined) return null;
  return wcagContrast(front, back);
}

const WCAG_AA_MINIMUM_CONTRAST = 4.5;
const WCAG_AAA_MINIMUM_CONTRAST = 7.0;
const SURFACES = ['--bg-canvas', '--bg-surface', '--bg-elevated', '--bg-subtle'];
const SURFACES_UNDER_ACCENT_INKS = ['--bg-canvas', '--bg-surface', '--bg-elevated'];
const INKS = ['--ink-primary', '--ink-body', '--ink-secondary', '--ink-muted'];
const ACCENT_INKS = ['--accent', '--accent-hover', '--status-info', '--status-warn', '--status-danger', '--status-ok', '--status-analogy'];
const REQUIRED_TOKENS = [...SURFACES, ...INKS, ...ACCENT_INKS, '--accent-ink'];
const AUDITED_INK_ON_SURFACE_PAIRS = [
  ...INKS.flatMap(ink => SURFACES.map(surface => [ink, surface])),
  ...ACCENT_INKS.flatMap(ink => SURFACES_UNDER_ACCENT_INKS.map(surface => [ink, surface])),
];
const TRANSLUCENT_BACKGROUNDS_AND_THE_INKS_ON_THEM = [
  ['--mark-bg', ['--ink-primary'], WCAG_AAA_MINIMUM_CONTRAST],
  ['--accent-surface', ['--ink-primary', '--ink-body', '--accent', '--accent-hover'], WCAG_AA_MINIMUM_CONTRAST],
];

const failsWcagAa = ratio => ratio !== null && ratio < WCAG_AA_MINIMUM_CONTRAST;
const mergeTokens = (under, over) => new Map([...under, ...over]);
const tokenOrEmpty = (tokens, name) => tokens.get(name) ?? '';
const isHexColor = value => value.startsWith('#') && readColor(value) !== undefined;
const isTranslucentColor = value => readColor(value)?.alpha !== undefined;

const over = (translucent, surface) => blend([readColor(surface), readColor(translucent)], 'normal');

function translucentBackgroundFailures(label, tokens, [background, inks, minimum]) {
  const level = minimum >= WCAG_AAA_MINIMUM_CONTRAST ? 'AAA' : 'AA';
  const pairs = inks.flatMap(ink => SURFACES.map(surface => [ink, surface, wcagContrast(readColor(tokens.get(ink)), over(tokens.get(background), tokens.get(surface)))]));
  return pairs
    .filter(([, , ratio]) => ratio < minimum)
    .map(
      ([ink, surface, ratio]) =>
        cliText('cli.wcag.translucentFailure', { level, theme: label, ink, inkColor: tokens.get(ink), background, surface, ratio: ratio.toFixed(2), minimum }),
    );
}

function auditTranslucentBackgrounds(label, tokens) {
  const missing = TRANSLUCENT_BACKGROUNDS_AND_THE_INKS_ON_THEM.filter(([background]) => !isTranslucentColor(tokenOrEmpty(tokens, background)));
  if (missing.length) return missing.map(([background]) => cliText('cli.wcag.notRgba', { theme: label, token: background }));
  return TRANSLUCENT_BACKGROUNDS_AND_THE_INKS_ON_THEM.flatMap(entry => translucentBackgroundFailures(label, tokens, entry));
}

function inkOnSurfaceFailures(label, tokens) {
  const failures = AUDITED_INK_ON_SURFACE_PAIRS.map(([ink, surface]) => [ink, surface, contrastRatio(tokens.get(ink), tokens.get(surface))])
    .filter(([, , ratio]) => failsWcagAa(ratio))
    .map(
      ([ink, surface, ratio]) =>
        cliText('cli.wcag.inkFailure', { theme: label, ink, inkColor: tokens.get(ink), surface, surfaceColor: tokens.get(surface), ratio: ratio.toFixed(2) }),
    );
  const accentInkRatio = contrastRatio(tokens.get('--accent-ink'), tokens.get('--accent'));
  if (failsWcagAa(accentInkRatio)) failures.push(cliText('cli.wcag.accentFailure', { theme: label, ratio: accentInkRatio.toFixed(2) }));
  return failures;
}

function auditTokenMap(label, tokens) {
  const missing = REQUIRED_TOKENS.filter(name => !isHexColor(tokenOrEmpty(tokens, name)));
  if (missing.length) return missing.map(name => cliText('cli.wcag.notHex', { theme: label, token: name }));
  return [...inkOnSurfaceFailures(label, tokens), ...auditTranslucentBackgrounds(label, tokens)];
}

const ROOT_ONLY = /^(?::root)+$/;
const isRootOnly = selector => ROOT_ONLY.test(selector);
const PRINT = [/^@media print$/i];
const OS_LIGHT = [/^@media \(prefers-color-scheme:light\)$/i];
const normalSelectors = prelude => prelude.replace(/["'\s]/g, '').split(',');
const normalAtRule = atRule => atRule.replace(/\s*:\s*/g, ':').replace(/\s+/g, ' ');
const isInside = (atRules, wanted) => atRules.length === wanted.length && atRules.every((atRule, index) => wanted[index].test(normalAtRule(atRule)));

function themeTokens(rules, atRules, isThemeSelector) {
  const themeRules = rules.filter(rule => isInside(rule.atRules, atRules) && normalSelectors(rule.prelude).some(isThemeSelector));
  if (!themeRules.length) return null;
  const custom = themeRules.flatMap(({ declarations }) => declarations).filter(({ property }) => property.startsWith('--'));
  return new Map(custom.map(({ property, value }) => [property, cssText(value)]));
}

function auditThemeOverDark(label, tokensOfTheTheme, dark, missingThemeError) {
  if (tokensOfTheTheme === null) return [missingThemeError];
  return auditTokenMap(label, mergeTokens(dark, tokensOfTheTheme));
}

function printTokenProblems(rules, dark) {
  const printTokens = themeTokens(rules, PRINT, isRootOnly);
  if (!printTokens?.size) return [];
  return auditTokenMap('print', mergeTokens(dark, printTokens));
}

export function auditWcagCss(css) {
  const rules = styleRules(css);
  const dark = themeTokens(rules, [], isRootOnly);
  if (dark === null) return [cliText('cli.wcag.noDark')];
  return [
    ...auditTokenMap('dark', dark),
    ...auditThemeOverDark('light', themeTokens(rules, [], selector => selector === ':root[data-theme=light]'), dark, cliText('cli.wcag.noLight')),
    ...auditThemeOverDark('light (OS)', themeTokens(rules, OS_LIGHT, selector => selector === ':root:not([data-theme])'), dark, cliText('cli.wcag.noOsLight')),
    ...printTokenProblems(rules, dark),
  ];
}

const PURPLE_OKLCH_HUES = [275.0, 345.0];
const PURPLE_MIN_OKLCH_CHROMA = 0.04;

function colorOfNode(node) {
  if (isFunctionNode(node)) return COLOR_FUNCTIONS.has(node.getName().toLowerCase()) ? readColor(node.toString().toLowerCase()) : undefined;
  if (isTokenOf(node, TokenType.Hash)) return readColor(node.toString());
  const name = isTokenOf(node, TokenType.Ident) ? node.value[4].value.toLowerCase() : '';
  return Object.hasOwn(colorsNamed, name) ? readColor(name) : undefined;
}

function isPurple(color) {
  const { c: chroma, h: hue } = toOklch(color);
  return chroma >= PURPLE_MIN_OKLCH_CHROMA && hue !== undefined && PURPLE_OKLCH_HUES[0] <= hue && hue < PURPLE_OKLCH_HUES[1];
}

export function purpleColors(css) {
  const purple = [];
  walk(everyDeclarationValue(css), ({ node }) => {
    const color = colorOfNode(node);
    if (color !== undefined && isPurple(color)) purple.push(node.toString());
  });
  return purple;
}

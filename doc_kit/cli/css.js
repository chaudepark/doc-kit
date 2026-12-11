import fs from 'node:fs';
import { fail, readText } from './io.js';
import { PY_SPACE, formatFixed, pyStrip } from './text.js';

const SPACE = `[${PY_SPACE}]`;
const PY_WORD = '[\\p{L}\\p{N}_]';
export const NOT_AFTER_PY_WORD = `(?<!${PY_WORD})`;
export const NOT_BEFORE_PY_WORD = `(?!${PY_WORD})`;
const PY_IGNORECASE_LETTERS = { i: '[Ii\\u0130\\u0131]', k: '[Kk\\u212a]', s: '[Ss\\u017f]' };
const PY_IGNORECASE_A_TO_Z = '[A-Za-z\\u0130\\u0131\\u017f\\u212a]';

export const pyIgnoreCase = word => [...word].map(letter => PY_IGNORECASE_LETTERS[letter] ?? `[${letter.toUpperCase()}${letter}]`).join('');

const SPACE_RUN = new RegExp(`${SPACE}+`, 'u');

export const pySplit = text => text.split(SPACE_RUN).filter(part => part !== '');

export const pyCodePointPrefix = (text, length) => [...text].slice(0, length).join('');

const PY_FLOAT_LITERAL = /^-?(?:[0-9]+\.?[0-9]*|\.[0-9]+)$/;

function pyFloat(text) {
  if (!PY_FLOAT_LITERAL.test(text)) throw new Error(`ValueError: could not convert string to float: '${text}'`);
  return Number(text);
}

function pyFloatModulo(value, modulus) {
  const remainder = value % modulus;
  if (remainder === 0) return modulus < 0 ? -0 : 0;
  return modulus < 0 !== remainder < 0 ? remainder + modulus : remainder;
}

const copySign = (magnitude, sign) => (sign < 0 || Object.is(sign, -0) ? -Math.abs(magnitude) : Math.abs(magnitude));

function pyRound(value) {
  const nearest = Math.round(value);
  return nearest - value === 0.5 && nearest % 2 !== 0 ? nearest - 1 : nearest;
}

function pyHexTwoDigits(integer) {
  const digits = Math.abs(integer).toString(16);
  return integer < 0 ? `-${digits}` : digits.padStart(2, '0');
}

function pyPartition(text, separator) {
  const at = text.indexOf(separator);
  return at < 0 ? [text, ''] : [text.slice(0, at), text.slice(at + separator.length)];
}

const CSS_STRING_OR_COMMENT = /("(?:\\[^\n]|[^"\\])*"|'(?:\\[^\n]|[^'\\])*')|\/\*[\s\S]*?\*\//g;
const CSS_QUOTES = ['"', "'"];

const stripCommentsOutsideStrings = css => css.replace(CSS_STRING_OR_COMMENT, (_, quoted) => quoted || '');

function endOfQuotedString(css, openingQuoteIndex) {
  const quote = css[openingQuoteIndex];
  let index = openingQuoteIndex + 1;
  while (index < css.length && css[index] !== quote) index += css[index] === '\\' ? 2 : 1;
  return index + 1;
}

function endOfUnquotedRun(css, start) {
  let index = start;
  while (index < css.length && !CSS_QUOTES.includes(css[index])) index += 1;
  return index;
}

const WHITESPACE_RUN = new RegExp(`${SPACE}+`, 'gu');
const SPACE_AROUND_PUNCTUATION = new RegExp(`${SPACE}*([{};,>~])${SPACE}*`, 'gu');
const SPACE_AFTER_COLON = new RegExp(`:${SPACE}+`, 'gu');
const MEDIA_QUERY_KEYWORD_BEFORE_PAREN = new RegExp(`(?<!:)${NOT_AFTER_PY_WORD}(and|or|not)\\(`, 'gu');

function minifyUnquotedRun(segment) {
  return segment
    .replace(WHITESPACE_RUN, ' ')
    .replace(SPACE_AROUND_PUNCTUATION, '$1')
    .replace(SPACE_AFTER_COLON, ':')
    .replace(MEDIA_QUERY_KEYWORD_BEFORE_PAREN, '$1 (')
    .replaceAll(';}', '}');
}

function minifiedTokenAt(css, index) {
  if (CSS_QUOTES.includes(css[index])) {
    const end = endOfQuotedString(css, index);
    return { end, token: css.slice(index, end) };
  }
  const end = endOfUnquotedRun(css, index);
  return { end, token: minifyUnquotedRun(css.slice(index, end)) };
}

export function minifyCss(css) {
  const withoutComments = stripCommentsOutsideStrings(css);
  const tokens = [];
  let index = 0;
  while (index < withoutComments.length) {
    const { end, token } = minifiedTokenAt(withoutComments, index);
    tokens.push(token);
    index = end;
  }
  return pyStrip(tokens.join(''));
}

const KIT_CSS_URL = new URL('../assets/kit.css', import.meta.url);
const SRC_CSS_URL = new URL('../../src/kit.css', import.meta.url);

export function loadKitCss() {
  if (fs.existsSync(KIT_CSS_URL)) return pyStrip(readText(KIT_CSS_URL));
  if (fs.existsSync(SRC_CSS_URL)) return minifyCss(readText(SRC_CSS_URL));
  throw fail('dockit: kit.css not found');
}

const SIX_HEX_DIGITS = /^[0-9a-fA-F]{6}$/;

function hexToRgb(hex) {
  const stripped = pyStrip(hex).replace(/^#+/, '');
  const digits = [...stripped].length === 3 ? [...stripped].map(digit => digit + digit).join('') : stripped;
  if (!SIX_HEX_DIGITS.test(digits)) return null;
  return [0, 2, 4].map(start => parseInt(digits.slice(start, start + 2), 16) / 255.0);
}

const linearChannel = channel => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);

export function relativeLuminance(hex) {
  const rgb = hexToRgb(hex);
  if (rgb === null) return null;
  const [red, green, blue] = rgb.map(linearChannel);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function contrastRatio(foregroundHex, backgroundHex) {
  const foreground = relativeLuminance(foregroundHex);
  const background = relativeLuminance(backgroundHex);
  if (foreground === null || background === null) return null;
  return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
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
const END_OF_DECLARATION = `(?:;|(?=\\n?$))`;
const HEX_TOKEN = new RegExp(`(--[a-z0-9-]+)${SPACE}*:${SPACE}*(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6})${SPACE}*${END_OF_DECLARATION}`, 'gu');
const RGBA_CHANNEL = `${SPACE}*([0-9.]+)${SPACE}*`;
const RGBA_TOKEN = new RegExp(`(--[a-z0-9-]+)${SPACE}*:${SPACE}*rgba\\(${[1, 2, 3, 4].map(() => RGBA_CHANNEL).join(',')}\\)${SPACE}*${END_OF_DECLARATION}`, 'gu');
const PRINT_MEDIA_BLOCK_AT_END = new RegExp(`@media${SPACE}+print${SPACE}*\\{([\\s\\S]*)\\}${SPACE}*(?=\\n?$)`, 'u');
const tokenBlockAfter = selector => new RegExp(`${selector}${SPACE}*\\{([^}]+)\\}`, 'u');
const DARK_THEME_BLOCK = tokenBlockAfter('(?<![\\p{L}\\p{N}_\\]\\-]):root');
const CHOSEN_LIGHT_THEME_BLOCK = tokenBlockAfter(':root\\[data-theme=["\']?light["\']?\\]');
const OS_LIGHT_THEME_BLOCK = tokenBlockAfter(
  `@media${SPACE}*\\(${SPACE}*prefers-color-scheme${SPACE}*:${SPACE}*light${SPACE}*\\)${SPACE}*\\{${SPACE}*:root:not\\(\\[data-theme\\]\\)`,
);
const PRINT_ROOT_BLOCK = tokenBlockAfter(':root');

const failsWcagAa = ratio => ratio !== null && ratio < WCAG_AA_MINIMUM_CONTRAST;
const mergeTokens = (under, over) => new Map([...under, ...over]);
const tokenOrEmpty = (tokens, name) => tokens.get(name) ?? '';

function over(rgba, surfaceHex) {
  const [red, green, blue, alpha] = rgba.split(',').map(pyFloat);
  const under = hexToRgb(surfaceHex) ?? [0.0, 0.0, 0.0];
  const blended = [red, green, blue].map((top, channel) => (alpha * top) / 255.0 + (1 - alpha) * under[channel]);
  return `#${blended.map(channel => pyHexTwoDigits(pyRound(channel * 255))).join('')}`;
}

function translucentBackgroundFailures(label, tokens, [background, inks, minimum]) {
  const level = minimum >= WCAG_AAA_MINIMUM_CONTRAST ? 'AAA' : 'AA';
  const pairs = inks.flatMap(ink => SURFACES.map(surface => [ink, surface, contrastRatio(tokens.get(ink), over(tokens.get(background), tokens.get(surface)))]));
  return pairs
    .filter(([, , ratio]) => ratio !== null && ratio < minimum)
    .map(
      ([ink, surface, ratio]) =>
        `WCAG ${level} contrast failure [${label}]: ${ink} (${tokens.get(ink)}) on ${background} over ${surface} = ${formatFixed(ratio, 2)}:1 (< ${minimum}:1)`,
    );
}

function auditTranslucentBackgrounds(label, tokens) {
  const missing = TRANSLUCENT_BACKGROUNDS_AND_THE_INKS_ON_THEM.filter(([background]) => !tokenOrEmpty(tokens, background).includes(','));
  if (missing.length) return missing.map(([background]) => `WCAG audit [${label}]: ${background} is missing or not an rgba() color`);
  return TRANSLUCENT_BACKGROUNDS_AND_THE_INKS_ON_THEM.flatMap(entry => translucentBackgroundFailures(label, tokens, entry));
}

function inkOnSurfaceFailures(label, tokens) {
  const failures = AUDITED_INK_ON_SURFACE_PAIRS.map(([ink, surface]) => [ink, surface, contrastRatio(tokens.get(ink), tokens.get(surface))])
    .filter(([, , ratio]) => failsWcagAa(ratio))
    .map(
      ([ink, surface, ratio]) =>
        `WCAG AA contrast failure [${label}]: ${ink} (${tokens.get(ink)}) on ${surface} (${tokens.get(surface)}) = ${formatFixed(ratio, 2)}:1 (< 4.5:1)`,
    );
  const accentInkRatio = contrastRatio(tokens.get('--accent-ink'), tokens.get('--accent'));
  if (failsWcagAa(accentInkRatio)) failures.push(`WCAG AA contrast failure [${label}]: --accent-ink on --accent = ${formatFixed(accentInkRatio, 2)}:1 (< 4.5:1)`);
  return failures;
}

function auditTokenMap(label, tokens) {
  const missing = REQUIRED_TOKENS.filter(name => !tokenOrEmpty(tokens, name).startsWith('#'));
  if (missing.length) return missing.map(name => `WCAG audit [${label}]: ${name} is missing or not a #rgb / #rrggbb color`);
  return [...inkOnSurfaceFailures(label, tokens), ...auditTranslucentBackgrounds(label, tokens)];
}

function tokenBlock(css, blockPattern) {
  const match = blockPattern.exec(css);
  if (!match) return null;
  const declarations = match[1].replaceAll(';', ';\n');
  const tokens = new Map();
  for (const [, name, ...channels] of declarations.matchAll(RGBA_TOKEN)) tokens.set(name, channels.join(','));
  for (const [, name, value] of declarations.matchAll(HEX_TOKEN)) tokens.set(name, value);
  return tokens;
}

function auditThemeOverDark(label, themeTokens, dark, missingThemeError) {
  if (themeTokens === null) return [missingThemeError];
  return auditTokenMap(label, mergeTokens(dark, themeTokens));
}

function printTokenProblems(printBlock, dark) {
  const printTokens = printBlock ? tokenBlock(printBlock[1], PRINT_ROOT_BLOCK) : null;
  if (!printTokens?.size) return [];
  return auditTokenMap('print', mergeTokens(dark, printTokens));
}

export function auditWcagCss(css) {
  const printBlock = PRINT_MEDIA_BLOCK_AT_END.exec(css);
  const screen = printBlock ? css.slice(0, printBlock.index) : css;
  const dark = tokenBlock(screen, DARK_THEME_BLOCK);
  if (dark === null) return ['WCAG audit: no :root dark theme tokens found'];
  return [
    ...auditTokenMap('dark', dark),
    ...auditThemeOverDark('light', tokenBlock(screen, CHOSEN_LIGHT_THEME_BLOCK), dark, 'WCAG audit: no :root[data-theme=light] theme tokens found'),
    ...auditThemeOverDark(
      'light (OS)',
      tokenBlock(screen, OS_LIGHT_THEME_BLOCK),
      dark,
      'WCAG audit: no light theme for prefers-color-scheme: light (:root:not([data-theme]))',
    ),
    ...printTokenProblems(printBlock, dark),
  ];
}

const PURPLE_OKLCH_HUES = [275.0, 345.0];
const PURPLE_MIN_OKLCH_CHROMA = 0.04;
const NAMED_PURPLE_FAMILY = new Map([
  ['blueviolet', '#8a2be2'],
  ['darkmagenta', '#8b008b'],
  ['darkorchid', '#9932cc'],
  ['darkslateblue', '#483d8b'],
  ['darkviolet', '#9400d3'],
  ['fuchsia', '#ff00ff'],
  ['indigo', '#4b0082'],
  ['magenta', '#ff00ff'],
  ['mediumorchid', '#ba55d3'],
  ['mediumpurple', '#9370db'],
  ['mediumslateblue', '#7b68ee'],
  ['orchid', '#da70d6'],
  ['plum', '#dda0dd'],
  ['purple', '#800080'],
  ['rebeccapurple', '#663399'],
  ['slateblue', '#6a5acd'],
  ['thistle', '#d8bfd8'],
  ['violet', '#ee82ee'],
]);
const DECLARATION_BLOCK = /\{([^{}]*)\}/g;
const COLOR_FUNCTION = `(?:${pyIgnoreCase('rgb')}${pyIgnoreCase('a')}?|${pyIgnoreCase('hsl')}${pyIgnoreCase('a')}?|${pyIgnoreCase('oklch')})`;
const COLOR_SPELLING = new RegExp(
  `#[0-9A-Fa-f]{3,8}${NOT_BEFORE_PY_WORD}|${NOT_AFTER_PY_WORD}${COLOR_FUNCTION}\\([^()]*\\)|${NOT_AFTER_PY_WORD}${PY_IGNORECASE_A_TO_Z}+${NOT_BEFORE_PY_WORD}`,
  'gu',
);
const NUMBER = /-?[0-9]*\.?[0-9]+%?/g;
const ONE_THIRD = 1.0 / 3.0;
const ONE_SIXTH = 1.0 / 6.0;
const TWO_THIRD = 2.0 / 3.0;
const RADIANS_TO_DEGREES = 180.0 / Math.PI;

const numbersIn = args => args.match(NUMBER) ?? [];

const fraction = (number, scaleOfAPlainNumber) => (number.endsWith('%') ? pyFloat(number.slice(0, -1)) / 100.0 : pyFloat(number) / scaleOfAPlainNumber);

function srgbOfHex(spelling) {
  const stripped = spelling.replace(/^#+/, '');
  const digits = stripped.length === 3 || stripped.length === 4 ? [...stripped].map(digit => digit + digit).join('') : stripped;
  return digits.length === 6 || digits.length === 8 ? hexToRgb(digits.slice(0, 6)) : null;
}

function srgbOfRgb(args) {
  const parts = numbersIn(args);
  return parts.length >= 3 ? [fraction(parts[0], 255.0), fraction(parts[1], 255.0), fraction(parts[2], 255.0)] : null;
}

function hlsChannel(m1, m2, hueTurns) {
  const hue = pyFloatModulo(hueTurns, 1.0);
  if (hue < ONE_SIXTH) return m1 + (m2 - m1) * hue * 6.0;
  if (hue < 0.5) return m2;
  if (hue < TWO_THIRD) return m1 + (m2 - m1) * (TWO_THIRD - hue) * 6.0;
  return m1;
}

function hlsToRgb(hue, lightness, saturation) {
  if (saturation === 0.0) return [lightness, lightness, lightness];
  const m2 = lightness <= 0.5 ? lightness * (1.0 + saturation) : lightness + saturation - lightness * saturation;
  const m1 = 2.0 * lightness - m2;
  return [hlsChannel(m1, m2, hue + ONE_THIRD), hlsChannel(m1, m2, hue), hlsChannel(m1, m2, hue - ONE_THIRD)];
}

function srgbOfHsl(args) {
  const parts = numbersIn(args);
  if (parts.length < 3) return null;
  const hue = pyFloatModulo(pyFloat(parts[0].replace(/%+$/, '')), 360) / 360.0;
  return hlsToRgb(hue, fraction(parts[2], 100.0), fraction(parts[1], 100.0));
}

const signedCubeRoot = value => copySign(Math.abs(value) ** (1 / 3), value);

function oklchOfSrgb(rgb) {
  const [red, green, blue] = rgb.map(linearChannel);
  const [long, medium, short] = [
    0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue,
    0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue,
    0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue,
  ].map(signedCubeRoot);
  const a = 1.9779984951 * long - 2.428592205 * medium + 0.4505937099 * short;
  const bAxis = 0.0259040371 * long + 0.7827717662 * medium - 0.808675766 * short;
  return [Math.hypot(a, bAxis), pyFloatModulo(RADIANS_TO_DEGREES * Math.atan2(bAxis, a), 360)];
}

function oklchOfOklch(args) {
  const parts = numbersIn(args);
  if (parts.length < 3) return null;
  return [fraction(parts[1], 1.0) * (parts[1].endsWith('%') ? 0.4 : 1.0), pyFloatModulo(pyFloat(parts[2]), 360)];
}

const SRGB_READERS = new Map([
  ['rgb', srgbOfRgb],
  ['rgba', srgbOfRgb],
  ['hsl', srgbOfHsl],
  ['hsla', srgbOfHsl],
]);

function srgbOfSpelling(colorFunction, args, lowered) {
  if (SRGB_READERS.has(colorFunction)) return SRGB_READERS.get(colorFunction)(args);
  return srgbOfHex(lowered.startsWith('#') ? lowered : (NAMED_PURPLE_FAMILY.get(lowered) ?? ''));
}

function chromaAndHue(spelling) {
  const lowered = spelling.toLowerCase();
  const [colorFunction, args] = pyPartition(lowered, '(');
  if (colorFunction === 'oklch') return oklchOfOklch(args);
  const rgb = srgbOfSpelling(colorFunction, args, lowered);
  return rgb ? oklchOfSrgb(rgb) : null;
}

function isPurple(spelling) {
  const chromaHue = chromaAndHue(spelling);
  if (chromaHue === null) return false;
  const [chroma, hue] = chromaHue;
  return chroma >= PURPLE_MIN_OKLCH_CHROMA && PURPLE_OKLCH_HUES[0] <= hue && hue < PURPLE_OKLCH_HUES[1];
}

export function purpleColors(css) {
  const withoutStringsOrComments = css.replace(CSS_STRING_OR_COMMENT, '');
  const values = [...withoutStringsOrComments.matchAll(DECLARATION_BLOCK)].flatMap(([, block]) =>
    block.split(';').map(declaration => pyPartition(declaration, ':')[1]),
  );
  return values.flatMap(value => (value.match(COLOR_SPELLING) ?? []).filter(isPurple));
}

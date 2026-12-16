import { contrastOverLayers, contrastRatio, isHexColor, isTranslucentColor } from './colors.ts';
import { type StyleRule, cssText, styleRules } from './css.ts';
import { cliText } from './lang.ts';

type ThemeTokens = ReadonlyMap<string, string>;
type InkOnSurface = readonly [ink: string, surface: string];

interface TranslucentBackground {
  readonly background: string;
  readonly inks: readonly string[];
  readonly minimum: number;
}

interface Theme {
  readonly label: string;
  readonly tokens: ThemeTokens;
}

interface MeasuredPair {
  readonly ink: string;
  readonly surface: string;
  readonly ratio: number | null;
}

const WCAG_AA_MINIMUM_CONTRAST = 4.5;
const WCAG_AAA_MINIMUM_CONTRAST = 7.0;
const SURFACES: readonly string[] = ['--bg-canvas', '--bg-surface', '--bg-elevated', '--bg-subtle'];
const SURFACES_UNDER_ACCENT_INKS: readonly string[] = ['--bg-canvas', '--bg-surface', '--bg-elevated'];
const INKS: readonly string[] = ['--ink-primary', '--ink-body', '--ink-secondary', '--ink-muted'];
const ACCENT_INKS: readonly string[] = ['--accent', '--accent-hover', '--status-info', '--status-warn', '--status-danger', '--status-ok', '--status-analogy'];
const REQUIRED_TOKENS: readonly string[] = [...SURFACES, ...INKS, ...ACCENT_INKS, '--accent-ink'];
const AUDITED_INK_ON_SURFACE_PAIRS: readonly InkOnSurface[] = [
  ...INKS.flatMap(ink => SURFACES.map((surface): InkOnSurface => [ink, surface])),
  ...ACCENT_INKS.flatMap(ink => SURFACES_UNDER_ACCENT_INKS.map((surface): InkOnSurface => [ink, surface])),
];
const TRANSLUCENT_BACKGROUNDS_AND_THE_INKS_ON_THEM: readonly TranslucentBackground[] = [
  { background: '--mark-bg', inks: ['--ink-primary'], minimum: WCAG_AAA_MINIMUM_CONTRAST },
  { background: '--accent-surface', inks: ['--ink-primary', '--ink-body', '--accent', '--accent-hover'], minimum: WCAG_AA_MINIMUM_CONTRAST },
];

const failsWcagAa = (ratio: number): boolean => ratio < WCAG_AA_MINIMUM_CONTRAST;
const mergeTokens = (under: ThemeTokens, over: ThemeTokens): ThemeTokens => new Map([...under, ...over]);
const tokenOrEmpty = (tokens: ThemeTokens, name: string): string => tokens.get(name) ?? '';

function translucentPairs({ tokens }: Theme, { background, inks }: TranslucentBackground): MeasuredPair[] {
  const translucent = tokenOrEmpty(tokens, background);
  return inks.flatMap(ink => SURFACES.map(surface => ({ ink, surface, ratio: contrastOverLayers({ ink: tokenOrEmpty(tokens, ink), translucent, surface: tokenOrEmpty(tokens, surface) }) })));
}

function translucentBackgroundFailures(theme: Theme, entry: TranslucentBackground): string[] {
  const { background, minimum } = entry;
  const level = minimum >= WCAG_AAA_MINIMUM_CONTRAST ? 'AAA' : 'AA';
  return translucentPairs(theme, entry).flatMap(({ ink, surface, ratio }) => (ratio !== null && ratio < minimum
    ? [cliText('cli.wcag.translucentFailure', { level, theme: theme.label, ink, inkColor: tokenOrEmpty(theme.tokens, ink), background, surface, ratio: ratio.toFixed(2), minimum })]
    : []));
}

function auditTranslucentBackgrounds(theme: Theme): string[] {
  const missing = TRANSLUCENT_BACKGROUNDS_AND_THE_INKS_ON_THEM.filter(({ background }) => !isTranslucentColor(tokenOrEmpty(theme.tokens, background)));
  if (missing.length) return missing.map(({ background }) => cliText('cli.wcag.notRgba', { theme: theme.label, token: background }));
  return TRANSLUCENT_BACKGROUNDS_AND_THE_INKS_ON_THEM.flatMap(entry => translucentBackgroundFailures(theme, entry));
}

function inkOnSurfaceFailure({ label, tokens }: Theme, { ink, surface, ratio }: MeasuredPair): string[] {
  if (ratio === null || !failsWcagAa(ratio)) return [];
  const colors = { inkColor: tokenOrEmpty(tokens, ink), surfaceColor: tokenOrEmpty(tokens, surface) };
  return [cliText('cli.wcag.inkFailure', { theme: label, ink, surface, ...colors, ratio: ratio.toFixed(2) })];
}

function inkOnSurfaceFailures(theme: Theme): string[] {
  const { tokens } = theme;
  const measured = AUDITED_INK_ON_SURFACE_PAIRS.map(([ink, surface]) => ({ ink, surface, ratio: contrastRatio(tokens.get(ink), tokens.get(surface)) }));
  const failures = measured.flatMap(pair => inkOnSurfaceFailure(theme, pair));
  const accentInkRatio = contrastRatio(tokens.get('--accent-ink'), tokens.get('--accent'));
  if (accentInkRatio !== null && failsWcagAa(accentInkRatio)) failures.push(cliText('cli.wcag.accentFailure', { theme: theme.label, ratio: accentInkRatio.toFixed(2) }));
  return failures;
}

function auditTokenMap(theme: Theme): string[] {
  const missing = REQUIRED_TOKENS.filter(name => !isHexColor(tokenOrEmpty(theme.tokens, name)));
  if (missing.length) return missing.map(name => cliText('cli.wcag.notHex', { theme: theme.label, token: name }));
  return [...inkOnSurfaceFailures(theme), ...auditTranslucentBackgrounds(theme)];
}

const ROOT_ONLY = /^(?::root)+$/;
const isRootOnly = (selector: string): boolean => ROOT_ONLY.test(selector);
const PRINT: readonly RegExp[] = [/^@media print$/i];
const OS_LIGHT: readonly RegExp[] = [/^@media \(prefers-color-scheme:light\)$/i];
const normalSelectors = (prelude: string): string[] => prelude.replace(/["'\s]/g, '').split(',');
const normalAtRule = (atRule: string): string => atRule.replace(/\s*:\s*/g, ':').replace(/\s+/g, ' ');
const isInside = (atRules: readonly string[], wanted: readonly RegExp[]): boolean => atRules.length === wanted.length && atRules.every((atRule, index) => wanted[index]?.test(normalAtRule(atRule)));

function themeTokens(rules: readonly StyleRule[], atRules: readonly RegExp[], isThemeSelector: (selector: string) => boolean): ThemeTokens | null {
  const themeRules = rules.filter(rule => isInside(rule.atRules, atRules) && normalSelectors(rule.prelude).some(isThemeSelector));
  if (!themeRules.length) return null;
  const custom = themeRules.flatMap(({ declarations }) => declarations).filter(({ property }) => property.startsWith('--'));
  return new Map(custom.map(({ property, value }) => [property, cssText(value)]));
}

function auditThemeOverDark(label: string, tokensOfTheTheme: ThemeTokens | null, dark: ThemeTokens): string[] | null {
  if (tokensOfTheTheme === null) return null;
  return auditTokenMap({ label, tokens: mergeTokens(dark, tokensOfTheTheme) });
}

function printTokenProblems(rules: readonly StyleRule[], dark: ThemeTokens): string[] {
  const printTokens = themeTokens(rules, PRINT, isRootOnly);
  if (!printTokens?.size) return [];
  return auditTokenMap({ label: 'print', tokens: mergeTokens(dark, printTokens) });
}

const isLightTheme = (selector: string): boolean => selector === ':root[data-theme=light]';
const isOsLightTheme = (selector: string): boolean => selector === ':root:not([data-theme])';

export function auditWcagCss(css: string): string[] {
  const rules = styleRules(css);
  const dark = themeTokens(rules, [], isRootOnly);
  if (dark === null) return [cliText('cli.wcag.noDark')];
  return [
    ...auditTokenMap({ label: 'dark', tokens: dark }),
    ...(auditThemeOverDark('light', themeTokens(rules, [], isLightTheme), dark) ?? [cliText('cli.wcag.noLight')]),
    ...(auditThemeOverDark('light (OS)', themeTokens(rules, OS_LIGHT, isOsLightTheme), dark) ?? [cliText('cli.wcag.noOsLight')]),
    ...printTokenProblems(rules, dark),
  ];
}

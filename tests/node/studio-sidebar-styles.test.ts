import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'vitest';
import { contrastRatio } from '../../packages/cli/cli/colors.ts';
import { declarations, everyDeclaration, stylesheet } from './css-ast.ts';
import { REPO } from './run.ts';

const STUDIO_CSS = fs.readFileSync(`${REPO}/packages/cli/studio/styles/studio.css`, 'utf-8');
const ruleOf = (selector: string): Record<string, string> => declarations(STUDIO_CSS, selector);

test('long names wrap instead of ending in an ellipsis and folder and file rows differ in weight and spacing issue 136', () => {
  const name = ruleOf('.st-side-name');
  assert.equal(name['overflow-wrap'], 'anywhere');
  const [folderRow, fileRow] = [ruleOf('.st-side-folder'), ruleOf('.st-side-item')];
  assert.notEqual(folderRow['font-weight'], fileRow['font-weight']);
  assert.notDeepEqual([folderRow['padding-block'], folderRow['margin-top']], [fileRow['padding-block'], fileRow['margin-top']]);
  assert.match(ruleOf('.st-side-folder[aria-expanded="true"] .st-side-chevron')['transform'] ?? '', /rotate\(90deg\)/);
});

const STUDIO_TOKENS = new Map(Object.entries(declarations(STUDIO_CSS, ':root')).filter(([name]) => name.startsWith('--')));
const hexOf = (rgb: readonly number[]): string => `#${rgb.map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('')}`;
const rgbOf = (hex: string): number[] => [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16));

function surface(token: string): string | undefined {
  const value = STUDIO_TOKENS.get(token) ?? '';
  const rgba = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(value);
  if (!rgba) return STUDIO_TOKENS.get(token);
  const [red = 0, green = 0, blue = 0, alpha = 0] = rgba.slice(1).map(Number);
  return hexOf(rgbOf(STUDIO_TOKENS.get('--s1') ?? '').map((under, channel) => ([red, green, blue][channel] ?? 0) * alpha + under * (1 - alpha)));
}

const ICON_COLOURS_AND_THE_ROW_SURFACES_UNDER_THEM: readonly (readonly [string, readonly string[]])[] = [
  ['.st-side-chevron', ['--s1', '--s2']],
  ['.st-side-folder .st-side-icon', ['--s1', '--s2']],
  ['.st-side-item .st-side-icon', ['--s1', '--s2']],
  ['.st-side-item.active .st-side-icon', ['--acc-bg']],
];

function themedSelectorsAndQueries(): string[] {
  const themed: string[] = [];
  stylesheet(STUDIO_CSS).walkAtRules(rule => {
    themed.push(rule.params);
  });
  stylesheet(STUDIO_CSS).walkRules(rule => {
    themed.push(rule.selector);
  });
  return themed;
}

function assertTheIconContrasts(selector: string, surfaces: readonly string[]): void {
  const token = /^var\((--[\w-]+)\)$/.exec(ruleOf(selector)['color'] ?? '')?.[1];
  assert.ok(token, `${selector} takes its colour from a theme token`);
  for (const under of surfaces) {
    const ratio = contrastRatio(STUDIO_TOKENS.get(token), surface(under));
    assert.ok(ratio !== null && ratio >= 3, `${selector} ${token} on ${under} = ${ratio?.toFixed(2)}:1`);
  }
}

test('sidebar icons take theme colours with at least 3 to 1 contrast on every row surface issue 136', () => {
  assert.deepEqual(everyDeclaration(STUDIO_CSS).filter(([name]) => name === 'color-scheme'), [['color-scheme', 'dark']], 'studio has one theme, dark: a light theme must add its colours to this audit');
  assert.deepEqual(themedSelectorsAndQueries().filter(text => /prefers-color-scheme|data-theme/.test(text)), []);
  for (const [selector, surfaces] of ICON_COLOURS_AND_THE_ROW_SURFACES_UNDER_THEM) assertTheIconContrasts(selector, surfaces);
  const dim = contrastRatio('#3a3f48', surface('--s1'));
  assert.ok(dim !== null && dim < 3, 'the audit fails a dim icon');
});

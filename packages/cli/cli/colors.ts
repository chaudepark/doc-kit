import { type ComponentValue, isFunctionNode, isTokenNode, walk } from '../vendor/css-parser-algorithms/index.js';
import { TokenType } from '../vendor/css-tokenizer/index.js';
import { type Color, blend, colorsNamed, converter, modeHsl, modeLrgb, modeOklab, modeOklch, modeRgb, parse, useMode, wcagContrast } from '../vendor/culori/index.js';
import { everyDeclarationValue, isTokenOf } from './css.ts';

for (const mode of [modeRgb, modeLrgb, modeHsl, modeOklab, modeOklch]) useMode(mode);
const toOklch = converter('oklch');
const COLOR_FUNCTIONS: ReadonlySet<string> = new Set(['rgb', 'rgba', 'hsl', 'hsla', 'oklab', 'oklch', 'color']);
const PURPLE_OKLCH_HUES = [275.0, 345.0] as const;
const PURPLE_MIN_OKLCH_CHROMA = 0.04;

export function readColor(text: string): Color | undefined {
  try {
    return parse(text);
  } catch {
    return undefined;
  }
}

export function contrastRatio(foreground: string | undefined, background: string | undefined): number | null {
  const [front, back] = [readColor(foreground ?? ''), readColor(background ?? '')];
  if (front === undefined || back === undefined) return null;
  return wcagContrast(front, back);
}

export const isHexColor = (value: string): boolean => value.startsWith('#') && readColor(value) !== undefined;
export const isTranslucentColor = (value: string): boolean => readColor(value)?.alpha !== undefined;

export interface Layered {
  readonly ink: string;
  readonly translucent: string;
  readonly surface: string;
}

export function contrastOverLayers({ ink, translucent, surface }: Layered): number | null {
  const [front, over, under] = [readColor(ink), readColor(translucent), readColor(surface)];
  if (front === undefined || over === undefined || under === undefined) return null;
  return wcagContrast(front, blend([under, over], 'normal'));
}

const isNamedColor = (name: string): boolean => Object.hasOwn(colorsNamed, name);

function colorOfNode(node: ComponentValue): Color | undefined {
  if (isFunctionNode(node)) return COLOR_FUNCTIONS.has(node.getName().toLowerCase()) ? readColor(node.toString().toLowerCase()) : undefined;
  if (isTokenOf(node, TokenType.Hash)) return readColor(node.toString());
  const name = isTokenNode(node) && node.value[0] === TokenType.Ident ? node.value[4].value.toLowerCase() : '';
  return isNamedColor(name) ? readColor(name) : undefined;
}

function isPurple(color: Color): boolean {
  const { c: chroma, h: hue } = toOklch(color);
  return chroma >= PURPLE_MIN_OKLCH_CHROMA && hue !== undefined && PURPLE_OKLCH_HUES[0] <= hue && hue < PURPLE_OKLCH_HUES[1];
}

export function purpleColors(css: string): string[] {
  const purple: string[] = [];
  walk(everyDeclarationValue(css), ({ node }) => {
    const color = colorOfNode(node);
    if (color !== undefined && isPurple(color)) purple.push(node.toString());
  });
  return purple;
}

import assert from 'node:assert/strict';

export const JS_QUOTES = '\'"`';
export const RUST_QUOTES = '"';

interface ScanRules {
  readonly quotes: string;
  readonly comments: boolean;
}

interface Brackets {
  readonly open: string;
  readonly close: string;
}

const WITH_ANGLES: Brackets = { open: '({[<', close: ')}]>' };
const CLOSERS: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' };

export function endOfQuotedString(text: string, openingQuoteAt: number): number {
  const quote = text.charAt(openingQuoteAt);
  let position = openingQuoteAt + 1;
  while (position < text.length) {
    const char = text.charAt(position);
    if (char === quote) return position + 1;
    position += char === '\\' ? 2 : 1;
  }
  return text.length;
}

export function endOfJsComment(text: string, position: number): number | undefined {
  if (text.startsWith('//', position)) {
    const lineEnd = text.indexOf('\n', position + 2);
    return lineEnd === -1 ? text.length : lineEnd + 1;
  }
  if (!text.startsWith('/*', position)) return undefined;
  const commentEnd = text.indexOf('*/', position + 2);
  return commentEnd === -1 ? text.length : commentEnd + 2;
}

function skipFrom(text: string, position: number, rules: ScanRules): number | undefined {
  if (rules.quotes.includes(text.charAt(position))) return endOfQuotedString(text, position);
  return rules.comments ? endOfJsComment(text, position) : undefined;
}

function* unquotedCharacters(text: string, from: number, rules: ScanRules): Generator<readonly [string, number]> {
  let position = from;
  while (position < text.length) {
    const skipTo = skipFrom(text, position, rules);
    if (skipTo === undefined) yield [text.charAt(position), position];
    position = skipTo ?? position + 1;
  }
}

function depthAfter(char: string, depth: number, brackets: Brackets): number {
  if (brackets.open.includes(char)) return depth + 1;
  if (brackets.close.includes(char)) return Math.max(0, depth - 1);
  return depth;
}

export function extractBalanced(text: string, openAt: number, quotes = JS_QUOTES): string {
  const opener = text.charAt(openAt);
  const closer = CLOSERS[opener];
  assert.ok(closer, `no opening bracket at ${openAt}`);
  let depth = 0;
  for (const [char, position] of unquotedCharacters(text, openAt, { quotes, comments: true })) {
    depth += Number(char === opener) - Number(char === closer);
    if (depth === 0) return text.slice(openAt + 1, position);
  }
  throw new Error(`unbalanced ${opener}${closer} starting at ${openAt}`);
}

function piecesBetween(text: string, cuts: readonly number[]): string[] {
  const bounds = [-1, ...cuts, text.length];
  return bounds
    .slice(1)
    .map((end, position) => text.slice((bounds[position] ?? -1) + 1, end).trim())
    .filter(piece => piece !== '');
}

export function splitTopLevel(text: string, quotes = JS_QUOTES): string[] {
  const cuts: number[] = [];
  let depth = 0;
  for (const [char, position] of unquotedCharacters(text, 0, { quotes, comments: false })) {
    depth = depthAfter(char, depth, WITH_ANGLES);
    if (char === ',' && depth === 0) cuts.push(position);
  }
  return piecesBetween(text, cuts);
}

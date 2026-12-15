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

const PLAIN: Brackets = { open: '({[', close: ')}]' };
const WITH_ANGLES: Brackets = { open: '({[<', close: ')}]>' };
const CLOSERS: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' };
const MEMBER = /^(?:async\s+)?([A-Za-z_$][\w$]*)\s*(?:\(|:)/;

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

function nextQuote(entry: string, position: number, quote: string): string {
  const char = entry.charAt(position);
  if (quote !== '') return char === quote && (position === 0 || entry.charAt(position - 1) !== '\\') ? '' : quote;
  return JS_QUOTES.includes(char) ? char : '';
}

function* charactersOutsideQuotes(entry: string): Generator<readonly [string, number]> {
  let quote = '';
  for (let i = 0; i < entry.length; i += 1) {
    const wasQuoted = quote !== '';
    quote = nextQuote(entry, i, quote);
    if (!wasQuoted && quote === '') yield [entry.charAt(i), i];
  }
}

export function indexOfTheTopLevelColon(entry: string): number {
  let depth = 0;
  for (const [char, position] of charactersOutsideQuotes(entry)) {
    depth = depthAfter(char, depth, PLAIN);
    if (char === ':' && depth === 0) return position;
  }
  return -1;
}

function objectKey(entry: string): string {
  const colon = indexOfTheTopLevelColon(entry);
  const keyOrShorthandIdentifier = (colon === -1 ? entry : entry.slice(0, colon)).trim();
  const rawKey = keyOrShorthandIdentifier.replace(/^['"]+|['"]+$/g, '');
  assert.match(rawKey, /^[A-Za-z_$][\w$]*$/, `unexpected JS object key ${rawKey} in ${entry}`);
  return rawKey;
}

export function parseJsObjectKeys(objectLiteral: string): Set<string> {
  const literal = objectLiteral.trim();
  assert.ok(literal.startsWith('{') && literal.endsWith('}'), `expected JS object literal, got ${literal}`);
  return new Set(splitTopLevel(extractBalanced(literal, 0)).map(objectKey));
}

interface MemberScan {
  depth: number;
  resumeAt: number;
  readonly members: Set<string>;
}

function scanMember(scan: MemberScan, objectBody: string, [char, position]: readonly [string, number]): void {
  if (position < scan.resumeAt) return;
  const member = scan.depth === 0 ? MEMBER.exec(objectBody.slice(position)) : null;
  if (member === null) {
    scan.depth = depthAfter(char, scan.depth, PLAIN);
    return;
  }
  scan.members.add(member[1] ?? '');
  scan.resumeAt = position + member[0].length - 1;
}

export function parseJsObjectTopLevelMembers(objectBody: string): Set<string> {
  const scan: MemberScan = { depth: 0, resumeAt: 0, members: new Set() };
  for (const step of unquotedCharacters(objectBody, 0, { quotes: JS_QUOTES, comments: true })) scanMember(scan, objectBody, step);
  return scan.members;
}

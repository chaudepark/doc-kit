import { countOf } from './desktop-helpers.ts';

export interface RustLiteral {
  readonly line: number;
  readonly text: string;
  readonly before: string;
}

type Brace = readonly [number, string];
type Span = readonly [number, number];

const RUST_TOKEN = new RegExp(
  [
    String.raw`(?<comment>//[^\n]*|/\*.*?\*/)`,
    String.raw`(?<raw>b?r(?<hashes>#*)"(?<rawText>.*?)"\k<hashes>)`,
    String.raw`(?<string>b?"(?<stringText>(?:[^"\\]|\\.)*)")`,
    String.raw`(?<character>b?'(?:[^'\\\n]|\\(?:u\{[0-9a-fA-F]+\}|x[0-9a-fA-F]{2}|.))')`,
    String.raw`(?<lifetime>'[A-Za-z_]\w*)`,
    String.raw`(?<brace>[{}])`,
  ].join('|'),
  'gs',
);
const RUST_ESCAPES: Readonly<Record<string, string>> = { n: '\n', t: '\t', r: '\r', '0': '\0' };
const RUST_ESCAPE = /\\(?:u\{[0-9a-fA-F]+\}|x[0-9a-fA-F]{2}|.)/gs;
const CODE_ESCAPE = /^\\(?:u\{([0-9a-fA-F]+)\}|x([0-9a-fA-F]{2}))$/;
const RUST_TEST_MODULE = /#\[cfg\(test\)\]\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+\w+\s*\{/g;
export const JAPANESE_TEXT = /[぀-ヿ㐀-鿿＀-￯]/;
const ENGLISH_PROSE = /(?<![\w\p{L}\p{N}$.#-])[A-Za-z][a-z']+ [a-z']{2,}(?![\w\p{L}\p{N}-])/u;
const PANIC_MESSAGE_CALLS = ['.expect(', 'panic!(', 'unreachable!('];

function escapeOf(sequence: string): string {
  const code = CODE_ESCAPE.exec(sequence);
  const hexDigits = code?.[1] ?? code?.[2];
  if (hexDigits !== undefined) return String.fromCodePoint(parseInt(hexDigits, 16));
  const escaped = sequence.slice(1);
  return RUST_ESCAPES[escaped] ?? escaped;
}

export const unescapeRust = (text: string): string => text.replace(/\\\n\s*/g, '').replace(RUST_ESCAPE, escapeOf);

function braceClosing(braces: readonly Brace[], openAt: number): number {
  let depth = 0;
  for (const [position, brace] of braces) {
    if (position < openAt) continue;
    depth += brace === '{' ? 1 : -1;
    if (depth === 0) return position;
  }
  return braces.at(-1)?.[0] ?? openAt;
}

function testModuleSpans(source: string, braces: readonly Brace[]): Span[] {
  return [...source.matchAll(RUST_TEST_MODULE)].map(found => {
    const openAt = found.index + found[0].length - 1;
    return [openAt, braceClosing(braces, openAt)] as const;
  });
}

function literalText(token: RegExpExecArray): string | undefined {
  const groups = token.groups ?? {};
  if (groups['raw'] !== undefined) return groups['rawText'] ?? '';
  return groups['string'] === undefined ? undefined : unescapeRust(groups['stringText'] ?? '');
}

function literalOf(source: string, token: RegExpExecArray, testModules: readonly Span[]): RustLiteral[] {
  const text = literalText(token);
  if (text === undefined) return [];
  if (testModules.some(([start, end]) => start <= token.index && token.index <= end)) return [];
  const prefix = source.slice(0, token.index);
  return [{ line: countOf(prefix, '\n') + 1, text, before: prefix.trimEnd() }];
}

export function rustStringLiterals(source: string): RustLiteral[] {
  const tokens = [...source.matchAll(RUST_TOKEN)];
  const braces = tokens.filter(token => token.groups?.['brace'] !== undefined).map(token => [token.index, token[0]] as const);
  const testModules = testModuleSpans(source, braces);
  return tokens.flatMap(token => literalOf(source, token, testModules));
}

export const isUserFacingText = (text: string): boolean => JAPANESE_TEXT.test(text) || ENGLISH_PROSE.test(text);

export const userFacingRustLiterals = (source: string): Array<readonly [number, string]> =>
  rustStringLiterals(source)
    .filter(({ text, before }) => isUserFacingText(text) && !PANIC_MESSAGE_CALLS.some(call => before.endsWith(call)))
    .map(({ line, text }) => [line, text] as const);

import { rustStringLiterals } from './rust-syntax.ts';

export const JAPANESE_TEXT = /[぀-ヿ㐀-鿿＀-￯]/;
const ENGLISH_PROSE = /(?<![\w\p{L}\p{N}$.#-])[A-Za-z][a-z']+ [a-z']{2,}(?![\w\p{L}\p{N}-])/u;

const isUserFacingText = (text: string): boolean => JAPANESE_TEXT.test(text) || ENGLISH_PROSE.test(text);

export const userFacingRustLiterals = (source: string): Array<readonly [number, string]> =>
  rustStringLiterals(source)
    .filter(({ text, isPanicMessage }) => !isPanicMessage && isUserFacingText(text))
    .map(({ line, text }) => [line, text] as const);

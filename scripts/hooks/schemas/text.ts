export const WHITESPACE = '\\t\\n\\v\\f\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';

const LINE_BREAK = new RegExp('\\r\\n|[\\n\\r\\v\\f\\x1c-\\x1e\\x85\\u2028\\u2029]');
const LEADING_WHITESPACE = new RegExp(`^[${WHITESPACE}]+`);
const TRAILING_WHITESPACE = new RegExp(`[${WHITESPACE}]+$`);
const WHITESPACE_RUN = new RegExp(`[${WHITESPACE}]+`);

export function splitLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.split(LINE_BREAK);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

export const nonEmptyLines = (text: string): string[] => splitLines(text).filter(line => line !== '');

export const stripStart = (text: string): string => text.replace(LEADING_WHITESPACE, '');

export const strip = (text: string): string => stripStart(text).replace(TRAILING_WHITESPACE, '');

export const words = (text: string): string[] => text.split(WHITESPACE_RUN).filter(word => word !== '');

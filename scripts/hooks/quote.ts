const ESCAPED = /[\\'\t\n\r]|[\p{C}\p{Zl}\p{Zp}]|(?! )\p{Zs}/gu;
const NAMED_ESCAPES = new Map([
  ['\\', '\\\\'],
  ['\t', '\\t'],
  ['\n', '\\n'],
  ['\r', '\\r'],
]);

const hexadecimal = (codePoint: number, digits: number): string => codePoint.toString(16).padStart(digits, '0');

function escaped(character: string, quote: string): string {
  if (character === "'") return quote === "'" ? "\\'" : character;
  const named = NAMED_ESCAPES.get(character);
  if (named !== undefined) return named;
  const codePoint = character.codePointAt(0) ?? 0;
  if (codePoint < 0x100) return `\\x${hexadecimal(codePoint, 2)}`;
  if (codePoint < 0x10000) return `\\u${hexadecimal(codePoint, 4)}`;
  return `\\U${hexadecimal(codePoint, 8)}`;
}

export function quoted(text: string): string {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'";
  return quote + text.replace(ESCAPED, character => escaped(character, quote)) + quote;
}

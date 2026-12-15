export const PY_SPACE = '\\t\\n\\v\\f\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const EDGE_SPACE = new RegExp(`^[${PY_SPACE}]+|[${PY_SPACE}]+$`, 'g');

export const pyStrip = (text: string): string => text.replace(EDGE_SPACE, '');

function isExactTie(value: number, digits: number): boolean {
  const expanded = Math.abs(value).toFixed(digits + 25);
  return /^50+$/.test(expanded.slice(expanded.indexOf('.') + 1 + digits));
}

function roundHalfEven(value: number, digits: number): string {
  const [whole = '', fraction = ''] = Math.abs(value).toFixed(digits + 1).split('.');
  const kept = BigInt(whole + fraction.slice(0, digits));
  const rounded = kept % 2n === 0n ? kept : kept + 1n;
  const text = rounded.toString().padStart(digits + 1, '0');
  const sign = value < 0 ? '-' : '';
  return digits ? `${sign}${text.slice(0, -digits)}.${text.slice(-digits)}` : `${sign}${text}`;
}

export function formatFixed(value: number, digits: number): string {
  return isExactTie(value, digits) ? roundHalfEven(value, digits) : value.toFixed(digits);
}

export function startTimer(): () => number {
  const started = performance.now();
  return () => performance.now() - started;
}

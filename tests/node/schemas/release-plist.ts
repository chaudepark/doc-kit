import { parse, type PlistValue } from 'plist';
import { readRepoText } from './release-repo.ts';

export type { PlistValue };

export interface PlistDict {
  readonly [key: string]: PlistValue;
}

const isPlistDict = (value: PlistValue | undefined): value is PlistDict =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date) && !(value instanceof Uint8Array);

export function readPlistDict(rel: string): PlistDict {
  const root = parse(readRepoText(rel));
  if (isPlistDict(root)) return root;
  throw new TypeError(`${rel} does not hold a dictionary`);
}

export function plistDicts(value: PlistValue | undefined): PlistDict[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isPlistDict);
}

const isText = (value: PlistValue): value is string => typeof value === 'string';

export function plistTexts(value: PlistValue | undefined): string[] | undefined {
  if (!Array.isArray(value) || !value.every(isText)) return undefined;
  return value.filter(isText);
}

export const plistText = (value: PlistValue | undefined): string | undefined => (typeof value === 'string' ? value : undefined);

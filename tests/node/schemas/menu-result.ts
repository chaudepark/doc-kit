import fs from 'node:fs';

export interface MenuResult {
  readonly code: number;
  readonly shown: string;
  readonly opened: readonly string[];
}

type JsonRecord = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);

const isTextList = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');

export function menuResultIn(file: string): MenuResult {
  const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf-8'));
  if (!isRecord(parsed)) throw new TypeError(`${file} holds no menu result`);
  const { rc: code, shown, opened } = parsed;
  if (typeof code !== 'number' || typeof shown !== 'string' || !isTextList(opened)) throw new TypeError(`${file}: a menu result has rc, shown and opened`);
  return { code, shown, opened };
}

import fs from 'node:fs';

export type JsonRecord = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);

function parsedRecord(text: string, where: string): JsonRecord {
  const parsed: unknown = JSON.parse(text);
  if (isRecord(parsed)) return parsed;
  throw new TypeError(`${where} holds no JSON object`);
}

function textOf(value: unknown, where: string): string {
  if (typeof value === 'string') return value;
  throw new TypeError(`${where} is not a string`);
}

export function stringRecordIn(file: string): Record<string, string> {
  const parsed = parsedRecord(fs.readFileSync(file, 'utf-8'), file);
  return Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key, textOf(value, `${file}: ${key}`)]));
}

export const textFieldIn = (file: string, field: string): string => textOf(parsedRecord(fs.readFileSync(file, 'utf-8'), file)[field], `${file}: ${field}`);

export interface PackedFile {
  readonly path: string;
  readonly mode: number;
}

function packedFile(value: unknown): PackedFile {
  if (!isRecord(value)) throw new TypeError('npm pack lists a file that is not an object');
  const { path, mode } = value;
  if (typeof path !== 'string' || typeof mode !== 'number') throw new TypeError('npm pack lists a file without a path and a mode');
  return { path, mode };
}

export function npmPackFiles(report: string): PackedFile[] {
  const parsed: unknown = JSON.parse(report);
  const [first] = Array.isArray(parsed) ? parsed.map((item: unknown) => item) : [];
  const files = isRecord(first) ? first['files'] : undefined;
  if (!Array.isArray(files)) throw new TypeError('npm pack --json names no files');
  return files.map((file: unknown) => packedFile(file));
}

export function optionalRecordAt(record: JsonRecord, key: string): JsonRecord | undefined {
  const value = record[key];
  return isRecord(value) ? value : undefined;
}

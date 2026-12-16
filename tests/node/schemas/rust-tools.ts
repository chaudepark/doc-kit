import { readFileSync } from 'node:fs';
import { TomlDate, parse, type TomlTable, type TomlValue } from 'smol-toml';

export type { TomlTable } from 'smol-toml';

export interface ToolFinding {
  readonly code: string;
  readonly message: string;
  readonly file: string;
}

type JsonRecord = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);

const isTomlTable = (value: TomlValue | undefined): value is TomlTable =>
  typeof value === 'object' && !Array.isArray(value) && !(value instanceof TomlDate);

export const readToml = (path: string): TomlTable => parse(readFileSync(path, 'utf-8'));

export function tomlValue(table: TomlTable, keys: readonly string[]): TomlValue | undefined {
  let value: TomlValue | undefined = table;
  for (const key of keys) value = isTomlTable(value) ? value[key] : undefined;
  return value;
}

export function tomlTable(table: TomlTable, keys: readonly string[]): TomlTable {
  const value = tomlValue(table, keys);
  if (isTomlTable(value)) return value;
  throw new TypeError(`${keys.join('.')} is not a TOML table`);
}

export function tomlTables(table: TomlTable, keys: readonly string[]): TomlTable[] {
  const value = tomlValue(table, keys);
  if (Array.isArray(value) && value.every(isTomlTable)) return value;
  throw new TypeError(`${keys.join('.')} is not an array of TOML tables`);
}

export function tomlStrings(table: TomlTable, keys: readonly string[]): string[] {
  const value = tomlValue(table, keys);
  if (Array.isArray(value) && value.every(item => typeof item === 'string')) return value;
  throw new TypeError(`${keys.join('.')} is not an array of strings`);
}

export function tomlString(table: TomlTable, keys: readonly string[]): string {
  const value = tomlValue(table, keys);
  if (typeof value === 'string') return value;
  throw new TypeError(`${keys.join('.')} is not a string`);
}

const jsonLines = (output: string): unknown[] =>
  output
    .split('\n')
    .filter(line => line.startsWith('{'))
    .map((line): unknown => JSON.parse(line));

const textOf = (record: JsonRecord, key: string): string | undefined => {
  const value = record[key];
  return typeof value === 'string' ? value : undefined;
};

function firstSpanFile(message: JsonRecord): string {
  const spans = message['spans'];
  const first: unknown = Array.isArray(spans) ? spans[0] : undefined;
  return isRecord(first) ? (textOf(first, 'file_name') ?? '') : '';
}

function lintFinding(message: JsonRecord): ToolFinding[] {
  const code = isRecord(message['code']) ? textOf(message['code'], 'code') : undefined;
  const text = textOf(message, 'message');
  if (code === undefined || text === undefined) return [];
  return [{ code, message: text, file: firstSpanFile(message) }];
}

function clippyFinding(line: unknown): ToolFinding[] {
  if (!isRecord(line) || line['reason'] !== 'compiler-message') return [];
  const message = line['message'];
  return isRecord(message) ? lintFinding(message) : [];
}

export const clippyFindings = (stdout: string): ToolFinding[] => jsonLines(stdout).flatMap(clippyFinding);

function denyFinding(line: unknown): ToolFinding[] {
  if (!isRecord(line) || line['type'] !== 'diagnostic') return [];
  const fields = line['fields'];
  if (!isRecord(fields)) return [];
  const code = textOf(fields, 'code');
  const message = textOf(fields, 'message');
  return code === undefined || message === undefined ? [] : [{ code, message, file: '' }];
}

export const cargoDenyFindings = (stderr: string): ToolFinding[] => jsonLines(stderr).flatMap(denyFinding);

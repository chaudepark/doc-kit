import fs from 'node:fs';
import { cliText } from './lang.ts';

export class CliExit extends Error {
  readonly code: number;

  constructor(message: string, code = 1) {
    super(message);
    this.code = code;
  }
}

export const fail = (message: string): CliExit => new CliExit(message, 1);

export class UnicodeDecodeError extends Error {
  readonly reason: string;
  readonly start: number;

  constructor(reason: string, start: number) {
    super(reason);
    this.reason = reason;
    this.start = start;
  }
}

type ByteRange = readonly [low: number, high: number];

const CONTINUATION_RANGE: ByteRange = [0x80, 0xbf];
const SECOND_BYTE_RANGE: ReadonlyMap<number, ByteRange> = new Map([[0xe0, [0xa0, 0xbf]], [0xed, [0x80, 0x9f]], [0xf0, [0x90, 0xbf]], [0xf4, [0x80, 0x8f]]]);

const byteAt = (bytes: Uint8Array, offset: number): number => bytes[offset] ?? 0;
const isContinuation = (byte: number): boolean => byte >= 0x80 && byte <= 0xbf;

function sequenceLength(lead: number): number {
  if (lead < 0x80) return 1;
  if (lead < 0xc2 || lead > 0xf4) return 0;
  if (lead < 0xe0) return 2;
  return lead < 0xf0 ? 3 : 4;
}

function secondByteFits(lead: number, second: number): boolean {
  const [low, high] = SECOND_BYTE_RANGE.get(lead) ?? CONTINUATION_RANGE;
  return second >= low && second <= high;
}

function presentBytesFit(bytes: Uint8Array, offset: number, length: number): boolean {
  const present = Math.min(length, bytes.length - offset);
  if (present > 1 && !secondByteFits(byteAt(bytes, offset), byteAt(bytes, offset + 1))) return false;
  for (let i = 2; i < present; i++) if (!isContinuation(byteAt(bytes, offset + i))) return false;
  return true;
}

function firstUtf8Error(bytes: Uint8Array): UnicodeDecodeError | null {
  for (let offset = 0; offset < bytes.length;) {
    const length = sequenceLength(byteAt(bytes, offset));
    if (!length) return new UnicodeDecodeError('invalid-start-byte', offset);
    if (!presentBytesFit(bytes, offset, length)) return new UnicodeDecodeError('invalid-continuation-byte', offset);
    if (offset + length > bytes.length) return new UnicodeDecodeError('unexpected-end-of-data', offset);
    offset += length;
  }
  return null;
}

export function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw firstUtf8Error(bytes);
  }
}

export function decodeUtf8Sig(bytes: Uint8Array): string {
  const withoutBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
  return decodeUtf8(withoutBom);
}

export const universalNewlines = (text: string): string => text.replace(/\r\n?/g, '\n');

function rememberPath(error: unknown, file: string | URL): void {
  if (typeof error !== 'object' || error === null) return;
  const known = 'path' in error ? error.path : undefined;
  if (known === undefined || known === null) Object.assign(error, { path: String(file) });
}

function readBytes(file: string | URL): Buffer {
  try {
    return fs.readFileSync(file);
  } catch (error) {
    rememberPath(error, file);
    throw error;
  }
}

export function readText(file: string | URL): string {
  return universalNewlines(decodeUtf8(readBytes(file)));
}

export function writeText(file: string | URL, text: string): void {
  fs.writeFileSync(file, text, 'utf-8');
}

const STRERROR_CODES: readonly string[] = ['ENOENT', 'EACCES', 'EPERM', 'EISDIR', 'ENOTDIR', 'EEXIST', 'ENAMETOOLONG', 'ELOOP', 'ENOSPC', 'EROFS', 'EBUSY', 'EMFILE', 'EINVAL'];

export const decodeReasonText = (reason: string): string => cliText(`cli.utf8.${reason}`);

export const errorCodeOf = (error: unknown): string | undefined => (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' ? error.code : undefined);

export const isOsError = (error: unknown): boolean => typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' && 'syscall' in error && Boolean(error.syscall);

export interface OsErrorFields {
  readonly code?: string | undefined;
  readonly path?: string | undefined;
  readonly message?: string | undefined;
}

const strerrorOf = (error: OsErrorFields): string | undefined => (error.code !== undefined && STRERROR_CODES.includes(error.code) ? cliText(`cli.oserror.${error.code}`) : error.message);

export function osErrorMessage(command: string, error: OsErrorFields): string {
  const strerror = strerrorOf(error);
  return error.path ? `dockit ${command}: ${strerror}: ${error.path}` : `dockit ${command}: ${strerror}`;
}

const stringField = (error: object, name: string): string | undefined => {
  const value: unknown = Reflect.get(error, name);
  return typeof value === 'string' ? value : undefined;
};

export function osErrorFields(error: unknown): OsErrorFields | null {
  if (!isOsError(error) || typeof error !== 'object' || error === null) return null;
  return { code: stringField(error, 'code'), path: stringField(error, 'path'), message: stringField(error, 'message') };
}

export function commandFailureText(command: string, error: unknown): string | null {
  if (error instanceof UnicodeDecodeError) return cliText('cli.error.notUtf8', { command, reason: decodeReasonText(error.reason), start: error.start });
  const fields = osErrorFields(error);
  return fields === null ? null : osErrorMessage(command, fields);
}

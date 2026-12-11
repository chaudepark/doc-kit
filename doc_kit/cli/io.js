import fs from 'node:fs';

export class CliExit extends Error {
  constructor(message, code = 1) {
    super(message);
    this.code = code;
  }
}

export const fail = message => new CliExit(message, 1);

export class UnicodeDecodeError extends Error {
  constructor(reason, start) {
    super(`${reason} at byte ${start}`);
    this.reason = reason;
    this.start = start;
  }
}

const isContinuation = b => b >= 0x80 && b <= 0xbf;
const SECOND_BYTE_RANGE = { 0xe0: [0xa0, 0xbf], 0xed: [0x80, 0x9f], 0xf0: [0x90, 0xbf], 0xf4: [0x80, 0x8f] };

function sequenceLength(lead) {
  if (lead < 0x80) return 1;
  if (lead < 0xc2 || lead > 0xf4) return 0;
  if (lead < 0xe0) return 2;
  return lead < 0xf0 ? 3 : 4;
}

function secondByteFits(lead, second) {
  const [lo, hi] = SECOND_BYTE_RANGE[lead] || [0x80, 0xbf];
  return second >= lo && second <= hi;
}

function presentBytesFit(bytes, at, length) {
  const present = Math.min(length, bytes.length - at);
  if (present > 1 && !secondByteFits(bytes[at], bytes[at + 1])) return false;
  for (let k = 2; k < present; k++) if (!isContinuation(bytes[at + k])) return false;
  return true;
}

function firstUtf8Error(bytes) {
  for (let at = 0; at < bytes.length;) {
    const length = sequenceLength(bytes[at]);
    if (!length) return new UnicodeDecodeError('invalid start byte', at);
    if (!presentBytesFit(bytes, at, length)) return new UnicodeDecodeError('invalid continuation byte', at);
    if (at + length > bytes.length) return new UnicodeDecodeError('unexpected end of data', at);
    at += length;
  }
  return null;
}

export function decodeUtf8(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw firstUtf8Error(bytes);
  }
}

export function decodeUtf8Sig(bytes) {
  const withoutBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
  return decodeUtf8(withoutBom);
}

export const universalNewlines = text => text.replace(/\r\n?/g, '\n');

function readBytes(file) {
  try {
    return fs.readFileSync(file);
  } catch (error) {
    error.path = error.path ?? String(file);
    throw error;
  }
}

export function readText(file) {
  return universalNewlines(decodeUtf8(readBytes(file)));
}

export function writeText(file, text) {
  fs.writeFileSync(file, text, 'utf-8');
}

const STRERROR = {
  ENOENT: 'No such file or directory',
  EACCES: 'Permission denied',
  EPERM: 'Operation not permitted',
  EISDIR: 'Is a directory',
  ENOTDIR: 'Not a directory',
  EEXIST: 'File exists',
  ENAMETOOLONG: 'File name too long',
  ELOOP: 'Too many levels of symbolic links',
  ENOSPC: 'No space left on device',
  EROFS: 'Read-only file system',
  EBUSY: 'Resource busy',
  EMFILE: 'Too many open files',
  EINVAL: 'Invalid argument',
};

export const isOsError = error => Boolean(error && typeof error.code === 'string' && error.syscall);

export function osErrorMessage(command, error) {
  const strerror = STRERROR[error.code] || error.message;
  return error.path ? `dockit ${command}: ${strerror}: ${error.path}` : `dockit ${command}: [Errno ${-error.errno}] ${strerror}`;
}

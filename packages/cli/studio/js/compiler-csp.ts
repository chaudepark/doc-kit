type Sha256Registers = { a: number; b: number; c: number; d: number; e: number; f: number; g: number; h: number };

const _SHA256_ROUND_CONSTANTS = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const _SHA256_INITIAL_STATE: readonly number[] = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
const _rotr = (word: number, bits: number): number => (word >>> bits) | (word << (32 - bits));
const _wordAt = (words: Int32Array, index: number): number => words[index] ?? 0;
function _sha256PaddedMessage(bytes: Uint8Array): DataView {
  const padded = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bytes.length / 0x20000000));
  view.setUint32(padded.length - 4, (bytes.length * 8) >>> 0);
  return view;
}
function _sha256Expanded(schedule: Int32Array, round: number): number {
  const early = _wordAt(schedule, round - 15), late = _wordAt(schedule, round - 2);
  const sigma0 = _rotr(early, 7) ^ _rotr(early, 18) ^ (early >>> 3);
  const sigma1 = _rotr(late, 17) ^ _rotr(late, 19) ^ (late >>> 10);
  return (_wordAt(schedule, round - 16) + sigma0 + _wordAt(schedule, round - 7) + sigma1) | 0;
}
function _sha256Schedule(view: DataView, offset: number, schedule: Int32Array): void {
  for (let i = 0; i < 16; i++) schedule[i] = view.getUint32(offset + i * 4);
  for (let i = 16; i < 64; i++) schedule[i] = _sha256Expanded(schedule, i);
}
const _sha256Sum1 = (registers: Sha256Registers): number => (_rotr(registers.e, 6) ^ _rotr(registers.e, 11) ^ _rotr(registers.e, 25)) + ((registers.e & registers.f) ^ (~registers.e & registers.g));
const _sha256Sum0 = (registers: Sha256Registers): number => (_rotr(registers.a, 2) ^ _rotr(registers.a, 13) ^ _rotr(registers.a, 22)) + ((registers.a & registers.b) ^ (registers.a & registers.c) ^ (registers.b & registers.c));
function _sha256Round(registers: Sha256Registers, added: number): void {
  const sum1 = (registers.h + _sha256Sum1(registers) + added) | 0;
  const sum2 = _sha256Sum0(registers) | 0;
  registers.h = registers.g;
  registers.g = registers.f;
  registers.f = registers.e;
  registers.e = (registers.d + sum1) | 0;
  registers.d = registers.c;
  registers.c = registers.b;
  registers.b = registers.a;
  registers.a = (sum1 + sum2) | 0;
}
function _sha256Compress(state: Int32Array, schedule: Int32Array): void {
  const registers: Sha256Registers = { a: _wordAt(state, 0), b: _wordAt(state, 1), c: _wordAt(state, 2), d: _wordAt(state, 3), e: _wordAt(state, 4), f: _wordAt(state, 5), g: _wordAt(state, 6), h: _wordAt(state, 7) };
  for (let i = 0; i < 64; i++) _sha256Round(registers, _wordAt(_SHA256_ROUND_CONSTANTS, i) + _wordAt(schedule, i));
  [registers.a, registers.b, registers.c, registers.d, registers.e, registers.f, registers.g, registers.h].forEach((word, position) => {
    state[position] = (_wordAt(state, position) + word) | 0;
  });
}
function _sha256(bytes: Uint8Array): Uint8Array {
  const view = _sha256PaddedMessage(bytes);
  const state = new Int32Array(_SHA256_INITIAL_STATE);
  const schedule = new Int32Array(64);
  for (let offset = 0; offset < view.byteLength; offset += 64) {
    _sha256Schedule(view, offset, schedule);
    _sha256Compress(state, schedule);
  }
  const digest = new DataView(new ArrayBuffer(32));
  state.forEach((word, position) => digest.setInt32(position * 4, word));
  return new Uint8Array(digest.buffer);
}
const _utf8CodePoint = (char: string): number => (char.length === 1 && char >= '\ud800' && char <= '\udfff' ? 0xfffd : (char.codePointAt(0) ?? 0));
function _utf8Sequence(codePoint: number): number[] {
  if (codePoint < 0x80) return [codePoint];
  if (codePoint < 0x800) return [0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f)];
  if (codePoint < 0x10000) return [0xe0 | (codePoint >> 12), 0x80 | ((codePoint >> 6) & 0x3f), 0x80 | (codePoint & 0x3f)];
  return [0xf0 | (codePoint >> 18), 0x80 | ((codePoint >> 12) & 0x3f), 0x80 | ((codePoint >> 6) & 0x3f), 0x80 | (codePoint & 0x3f)];
}
function _utf8Bytes(text: string): Uint8Array {
  const bytes: number[] = [];
  for (const char of text) bytes.push(..._utf8Sequence(_utf8CodePoint(char)));
  return Uint8Array.from(bytes);
}
const _BASE64_DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function _base64OfDigest(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const triple = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const digits = [18, 12, 6, 0].map(shift => _BASE64_DIGITS[(triple >> shift) & 0x3f]).join('');
    out += digits.slice(0, Math.min(4, bytes.length - i + 1)).padEnd(4, '=');
  }
  return out;
}
const _SCRIPT_HASH_SOURCES = new Map<string, string>();
const _SCRIPT_HASH_SOURCES_KEPT = 16;
function _scriptHashSource(script: string): string {
  const known = _SCRIPT_HASH_SOURCES.get(script);
  if (known !== undefined) return known;
  if (_SCRIPT_HASH_SOURCES.size >= _SCRIPT_HASH_SOURCES_KEPT) _SCRIPT_HASH_SOURCES.clear();
  const source = `'sha256-${_base64OfDigest(_sha256(_utf8Bytes(script)))}'`;
  _SCRIPT_HASH_SOURCES.set(script, source);
  return source;
}
const _INLINE_SCRIPT_BODY = /<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi;
const _inlineScriptBodies = (html: unknown): string[] => [...String(html).matchAll(_INLINE_SCRIPT_BODY)].map(match => match[1] ?? '');
const _offlinePageCsp = (scripts: readonly string[]): string =>
  `default-src 'none'; style-src 'unsafe-inline'; script-src ${[...new Set(scripts.map(_scriptHashSource))].join(' ')}; img-src data:; font-src data:; base-uri 'none'; form-action 'none'`;

export { _inlineScriptBodies, _offlinePageCsp };

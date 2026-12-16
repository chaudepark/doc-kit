import { sha256 } from '../../vendor/noble-hashes/index.js';

const _base64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const _SCRIPT_HASH_SOURCES = new Map<string, string>();
const _SCRIPT_HASH_SOURCES_KEPT = 16;
function _scriptHashSource(script: string): string {
  const known = _SCRIPT_HASH_SOURCES.get(script);
  if (known !== undefined) return known;
  if (_SCRIPT_HASH_SOURCES.size >= _SCRIPT_HASH_SOURCES_KEPT) _SCRIPT_HASH_SOURCES.clear();
  const source = `'sha256-${_base64(sha256(new TextEncoder().encode(script)))}'`;
  _SCRIPT_HASH_SOURCES.set(script, source);
  return source;
}
const _INLINE_SCRIPT_BODY = /<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi;
const _inlineScriptBodies = (html: unknown): string[] => [...String(html).matchAll(_INLINE_SCRIPT_BODY)].map(match => match[1] ?? '');
const _offlinePageCsp = (scripts: readonly string[]): string =>
  `default-src 'none'; style-src 'unsafe-inline'; script-src ${[...new Set(scripts.map(_scriptHashSource))].join(' ')}; img-src data:; font-src data:; base-uri 'none'; form-action 'none'`;

export { _inlineScriptBodies, _offlinePageCsp };

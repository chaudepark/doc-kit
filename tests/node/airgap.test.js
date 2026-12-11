import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { REPO } from './harness.js';

const SOURCES = ['doc_kit/bin', 'doc_kit/cli'].flatMap(dir => fs.readdirSync(`${REPO}/${dir}`).filter(name => name.endsWith('.js')).map(name => `${dir}/${name}`));
const ALLOWED_BUILT_INS = new Set(['node:child_process', 'node:crypto', 'node:fs', 'node:os', 'node:path', 'node:url']);
const LOOPBACK_SERVERS = new Set(['doc_kit/cli/studio.js', 'doc_kit/cli/preview.js']);
const IMPORT = /^import\s[^'"]*['"]([^'"]+)['"];?$/gm;
const NETWORK_CLIENTS = /\bfetch\(|\bnew (?:XMLHttpRequest|WebSocket)\b|\bhttps?\.(?:request|get)\(|\bnet\.connect\(/;

test('the Node CLI imports only file, process and URL built-ins; only the two loopback servers import node:http', () => {
  assert.ok(SOURCES.length > 10, SOURCES.join(', '));
  for (const rel of SOURCES) {
    const source = fs.readFileSync(`${REPO}/${rel}`, 'utf-8');
    const imports = [...source.matchAll(IMPORT)].map(m => m[1]).filter(spec => !spec.startsWith('.'));
    const allowed = LOOPBACK_SERVERS.has(rel) ? new Set([...ALLOWED_BUILT_INS, 'node:http']) : ALLOWED_BUILT_INS;
    assert.deepEqual(imports.filter(spec => !allowed.has(spec)), [], `${rel} imports a module that can reach the network or a dependency`);
    assert.doesNotMatch(source, NETWORK_CLIENTS, `${rel} must not make network requests`);
    assert.doesNotMatch(source, /\bimport\s*\(/, `${rel}: no dynamic imports, so this list is the whole truth`);
  }
});

const listenCalls = rel => [...fs.readFileSync(`${REPO}/${rel}`, 'utf-8').matchAll(/\.listen\(([^)]*)\)/g)].map(m => `${rel}: .listen(${m[1]})`);

test('the loopback servers listen on 127.0.0.1 only', () => {
  const listens = [...LOOPBACK_SERVERS].flatMap(listenCalls);
  assert.ok(listens.length > 0, 'the servers listen somewhere');
  for (const call of listens) assert.match(call, /\(\w+, (?:LOOPBACK_ADDRESS|'127\.0\.0\.1')/, call);
  for (const rel of SOURCES.filter(rel => !LOOPBACK_SERVERS.has(rel))) assert.doesNotMatch(fs.readFileSync(`${REPO}/${rel}`, 'utf-8'), /\.listen\(/, rel);
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { REPO } from './run.js';

const SOURCES = ['packages/cli/bin', 'packages/cli/cli'].flatMap(dir => fs.readdirSync(`${REPO}/${dir}`, { recursive: true }).map(String).filter(name => /\.[jt]s$/.test(name)).map(name => `${dir}/${name}`));
const ALLOWED_BUILT_INS = new Set(['node:child_process', 'node:crypto', 'node:fs', 'node:os', 'node:path', 'node:url']);
const LOOPBACK_SERVERS = new Set(['packages/cli/cli/studio.js', 'packages/cli/cli/preview.js']);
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

const SCRIPT_SUFFIX = /\.[cm]?[jt]s$/;
const NETWORK_MODULES = ['http', 'https', 'http2', 'net', 'tls', 'dgram', 'dns', 'inspector', 'undici'];
const SCRIPT_LOADER_MODULES = ['module', 'vm', 'worker_threads', 'wasi'];
const FORBIDDEN_IN_THE_SHIPPED_CLI = new Set([...NETWORK_MODULES, ...SCRIPT_LOADER_MODULES]);
const WILDCARD_BANNED_PARENTS = new Set([...NETWORK_MODULES, 'module', 'vm']);
const FROM_SPECIFIER = /\bfrom\s*['"]([^'"]+)['"]/g;
const BARE_IMPORT = /^\s*import\s*['"]([^'"]+)['"]/gm;
const WILDCARD_IMPORT = /\b(?:import|export)\s*\*\s*(?:as\s+[\w$]+\s*)?from\s*['"]([^'"]+)['"]/g;
const DYNAMIC_IMPORT = /\bimport\s*\(|\b(?:require|createRequire|dlopen|_linkedBinding)\b|\bprocess\s*\.\s*binding\b/;

function scriptsUnder(dir) {
  return fs.readdirSync(`${REPO}/${dir}`, { recursive: true }).map(String).filter(name => SCRIPT_SUFFIX.test(name)).map(name => `${dir}/${name}`);
}

const moduleName = spec => spec.replace(/^node:/, '');
const topModule = spec => moduleName(spec).split('/')[0];
const specifiersOf = source => [...source.matchAll(FROM_SPECIFIER), ...source.matchAll(BARE_IMPORT)].map(m => m[1]);
const relativeTargets = (rel, source) => specifiersOf(source).filter(spec => spec.startsWith('.')).map(spec => path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec)));

function moduleClosure(roots) {
  const seen = new Set(roots);
  const queue = [...roots];
  while (queue.length) {
    const rel = queue.shift();
    const fresh = relativeTargets(rel, fs.readFileSync(`${REPO}/${rel}`, 'utf-8')).filter(target => !seen.has(target));
    for (const target of fresh) seen.add(target);
    queue.push(...fresh);
  }
  return [...seen].sort();
}

function isAllowedNetworkImport(rel, spec) {
  return LOOPBACK_SERVERS.has(rel) && moduleName(spec) === 'http';
}

function assertImportReachesNoNetwork(rel, spec) {
  if (spec.startsWith('.') || isAllowedNetworkImport(rel, spec)) return;
  assert.notEqual(moduleName(spec), 'module', `bare node:module import in ${rel}`);
  assert.ok(!FORBIDDEN_IN_THE_SHIPPED_CLI.has(moduleName(spec)), `outbound net import ${JSON.stringify(spec)} in ${rel}`);
  assert.ok(!FORBIDDEN_IN_THE_SHIPPED_CLI.has(topModule(spec)), `outbound net import ${JSON.stringify(spec)} in ${rel}`);
}

function assertTheShippedCliModuleReachesNoNetwork(rel) {
  const source = fs.readFileSync(`${REPO}/${rel}`, 'utf-8');
  for (const spec of specifiersOf(source)) assertImportReachesNoNetwork(rel, spec);
  for (const [, spec] of source.matchAll(WILDCARD_IMPORT)) assert.ok(!WILDCARD_BANNED_PARENTS.has(topModule(spec)), `wildcard import from ${JSON.stringify(spec)} in ${rel}`);
  assert.doesNotMatch(source, DYNAMIC_IMPORT, `dynamic import in ${rel}`);
  assert.doesNotMatch(source, NETWORK_CLIENTS, `${rel} must not make network requests`);
}

const VENDORED = 'packages/cli/vendor/';
const withoutCommentLines = source => source.replace(/^\s*(?:\/\/|\/\*|\*).*$/gm, '');

function assertTheVendoredModuleReachesNoNetwork(rel) {
  const source = withoutCommentLines(fs.readFileSync(`${REPO}/${rel}`, 'utf-8'));
  assert.deepEqual(specifiersOf(source).filter(spec => !spec.startsWith('.')), [], `${rel}: vendored code imports nothing but its own modules`);
  assert.doesNotMatch(source, DYNAMIC_IMPORT, `dynamic import in ${rel}`);
  assert.doesNotMatch(source, NETWORK_CLIENTS, `${rel} must not make network requests`);
}

function lintedDirectories() {
  const makefile = fs.readFileSync(`${REPO}/Makefile`, 'utf-8');
  const jsFiles = makefile.match(/^JS_FILES \?=(.*)$/m);
  const syntaxChecked = makefile.match(/^lint-js:[^\n]*\n\t@for f in ([^;]*);/m);
  assert.ok(jsFiles, 'missing JS_FILES ?= in the Makefile');
  assert.ok(syntaxChecked, 'missing the node --check loop of lint-js in the Makefile');
  return { oxlint: jsFiles[1].trim().split(/\s+/), nodeCheck: syntaxChecked[1].trim().split(/\s+/) };
}

function assertLinted(rel, linted) {
  const dir = path.posix.dirname(rel);
  assert.ok(linted.oxlint.some(root => dir === root || dir.startsWith(`${root}/`)), `${rel} is not held flat by oxlint (Makefile JS_FILES)`);
  if (rel.endsWith('.ts')) return;
  assert.ok(linted.nodeCheck.includes(`${dir}/*.js`) && rel.endsWith('.js'), `${rel} is not syntax-checked by lint-js`);
}

test('cli imports nothing that reaches the network', () => {
  assert.ok(['main.js', 'schemas/args.ts', 'main.mts'].every(name => SCRIPT_SUFFIX.test(name)), 'a module ported to TypeScript stays import-checked');
  const packageModules = [...scriptsUnder('packages/cli/bin'), ...scriptsUnder('packages/cli/cli')].sort();
  assert.ok(SOURCES.length >= 14, SOURCES.join(', '));
  assert.deepEqual(packageModules.filter(rel => !SOURCES.includes(rel)), [], 'every CLI module must be linted and import-checked');
  const checked = moduleClosure(SOURCES);
  assert.ok(checked.includes('packages/cli/studio/js/compiler.js'), checked.join(', '));
  assert.ok(checked.includes('packages/cli/vendor/zod/index.js'), 'the vendored Zod is held to the air gap too');
  const linted = lintedDirectories();
  const ours = checked.filter(rel => !rel.startsWith(VENDORED));
  for (const rel of ours) assertLinted(rel, linted);
  for (const rel of ours) assertTheShippedCliModuleReachesNoNetwork(rel);
  for (const rel of checked.filter(rel => rel.startsWith(VENDORED))) assertTheVendoredModuleReachesNoNetwork(rel);
});

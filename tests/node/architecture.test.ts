import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import {
  SRC_TAURI,
  TAURI_SOURCES,
  listRepoFilesDeep,
  readRepoText,
  repoPath,
  sorted,
  assertInOrder,
  countOf,
} from './desktop-helpers.ts';
import { rustFunction } from './rust-syntax.ts';
import { capabilityPermissions, tauriWithGlobalTauri } from './schemas/desktop.ts';
import { readToml, tomlTable, tomlValue, type TomlTable } from './schemas/rust-tools.ts';

const NO_BROWSER = 'tests/no-browser-in-tests';
const BROWSER_LAUNCH_MARKERS = [...['headless', 'remote-debugging'].map(option => '-' + '-' + option), '_find_browser' + '()', 'findBrowser' + '()'];
const NO_WEBVIEW_PERMISSION = 'Studio invokes only the app\'s own commands and Rust drives the dialog and opener plugins: the WebView gets no permission';
const ALLOWED_STORAGE_KEYS = new Set(['dk-ed-size', 'dk-side-w', 'dk-split-ratio', 'dk-studio-draft', 'dk-studio-lang']);
const FORBIDDEN_NETWORK_APIS = ['XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon'];

function linesThatLaunchABrowser(rel: string): string[] {
  return readRepoText(rel)
    .split('\n')
    .flatMap((line, position) => (BROWSER_LAUNCH_MARKERS.some(marker => line.includes(marker)) ? [`${rel}:${position + 1}`] : []));
}

test('no test starts a real browser', () => {
  assert.equal(existsSync(repoPath(NO_BROWSER)), false);
  const tests = listRepoFilesDeep('tests/node', /\.[jt]s$/);
  assert.deepEqual(tests.flatMap(linesThatLaunchABrowser), [], 'a test would start a real browser, which reaches the macOS keychain');
  assert.ok(readRepoText('tests/node/run.js').includes('export const NO_BROWSER = `${REPO}/tests/no-browser-in-tests`;'));
  assert.ok(readRepoText('tests/node/harness.js').includes('DOCKIT_BROWSER: FAKE_BROWSER'));
});

const DEPENDENCY_TABLES = ['dependencies', 'build-dependencies', 'dev-dependencies'];

const keysOf = (manifest: TomlTable, keys: readonly string[]): string[] => sorted(Object.keys(tomlTable(manifest, keys)));

type DependencyTable = readonly [string, string[]];

const tablesIn = (manifest: TomlTable, prefix: readonly string[]): DependencyTable[] =>
  DEPENDENCY_TABLES.filter(table => tomlValue(manifest, [...prefix, table]) !== undefined).map(table => [[...prefix, table].join('.'), keysOf(manifest, [...prefix, table])] as const);

function dependencyTables(manifest: TomlTable): Record<string, string[]> {
  const conditions = tomlValue(manifest, ['target']) === undefined ? [] : Object.keys(tomlTable(manifest, ['target']));
  return Object.fromEntries([...tablesIn(manifest, []), ...conditions.flatMap(condition => tablesIn(manifest, ['target', condition]))]);
}

const manifestOf = (rel: string): TomlTable => readToml(repoPath(rel));

function assertTheWorkspaceForbidsUnsafe(): void {
  const workspace = manifestOf('Cargo.toml');
  assert.equal(tomlValue(workspace, ['workspace', 'lints', 'rust', 'unsafe_code']), 'forbid');
  assert.deepEqual(dependencyTables(workspace), {});
  assert.equal(tomlValue(workspace, ['workspace', 'dependencies']), undefined);
  const core = manifestOf('crates/dockit-core/Cargo.toml');
  assert.equal(tomlValue(core, ['lints', 'workspace']), true);
  assert.deepEqual(
    dependencyTables(core),
    { dependencies: ['serde', 'serde_json', 'url'] },
    'url is already in the desktop tree through tauri and parses external links strictly (#109)',
  );
}

function assertTheStudioDependencies(): void {
  const studio = manifestOf(`${SRC_TAURI}/Cargo.toml`);
  assert.equal(tomlValue(studio, ['lints', 'workspace']), true);
  assert.deepEqual(
    dependencyTables(studio),
    {
      'build-dependencies': ['tauri-build'],
      dependencies: ['dockit-core', 'tauri', 'tauri-plugin-dialog', 'tauri-plugin-opener'],
      'target.cfg(target_os = "macos").dependencies': ['objc2-foundation'],
    },
    'tauri-plugin-opener hands a checked http(s) URL to the OS browser after a native confirm (#109); ' +
      'objc2-foundation, already in the tree through tauri, reads the macOS preferred languages safely (#114)',
  );
  assert.deepEqual({ ...tomlTable(studio, ['target', 'cfg(target_os = "macos")', 'dependencies', 'objc2-foundation']) }, {
    version: '0.3',
    'default-features': false,
    features: ['std', 'NSArray', 'NSLocale', 'NSString'],
  });
  assert.deepEqual({ ...tomlTable(studio, ['dependencies', 'tauri']) }, { version: '2', features: [] });
  assert.equal(
    tomlValue(studio, ['dependencies', 'tauri-plugin-dialog']),
    '2',
    'default features keep the GTK backend on Linux: rfd\'s zenity backend (`xdg-portal`) reports a dialog ' +
      'closed with Escape as the second custom button, which in the external-link confirm is 「開く」',
  );
  assert.equal(tomlValue(studio, ['dependencies', 'tauri-plugin-opener']), '2');
  assert.deepEqual({ ...tomlTable(studio, ['build-dependencies', 'tauri-build']) }, { version: '2', features: [] });
}

function assertOnlyRustCallsTheOpener(): void {
  assert.deepEqual(capabilityPermissions(repoPath(`${SRC_TAURI}/capabilities/default.json`)), [], NO_WEBVIEW_PERMISSION);
  assert.equal(tauriWithGlobalTauri(repoPath(`${SRC_TAURI}/tauri.conf.json`)), false);
}

test('rust direct dependencies capabilities and forbid unsafe', () => {
  assertTheWorkspaceForbidsUnsafe();
  assertTheStudioDependencies();
  assertOnlyRustCallsTheOpener();
});

const EXTERNAL_LINK_STEPS = [
  'check_external_url(&url)',
  '.try_begin()',
  'spawn_blocking(',
  '.message(url.prompt_message(lang))',
  '.title(lang.text("desktop.dialog.external.title"))',
  'OkCancelCustom(\n                lang.text("desktop.dialog.cancel"),\n                open_label.clone(),',
  '.blocking_show_with_result()',
  'if label == open_label',
  'open_in_browser(&url, lang)',
];

function assertTheConfirmComesBeforeTheOpen(cmdSrc: string): void {
  const { body } = rustFunction(cmdSrc, 'open_external_url');
  assertInOrder(body, EXTERNAL_LINK_STEPS, 'check, then one dialog at a time, then ask, then open only on the open button');
  assert.ok(body.includes('let open_label = lang.text("desktop.dialog.external.open");'));
  assert.equal(countOf(body, 'open_in_browser('), 1);
}

test('external links open only after the rust check and a native confirm', () => {
  const cmdSrc = readRepoText(`${TAURI_SOURCES}/commands.rs`);
  assertTheConfirmComesBeforeTheOpen(cmdSrc);
  assert.ok(rustFunction(cmdSrc, 'open_in_browser').body.includes('tauri_plugin_opener::open_url(url.as_str(), None::<&str>)'));
  assert.equal(countOf(cmdSrc, 'open_url('), 1);
  assert.match(readRepoText(`${TAURI_SOURCES}/lib.rs`), /\.manage\(ExternalLinkState::default\(\)\)/);
  assert.deepEqual(
    capabilityPermissions(repoPath(`${SRC_TAURI}/capabilities/default.json`)),
    [],
    'the untrusted WebView gets no permission, so it cannot reach the opener plugin itself',
  );
});

function assertLoopbackFetchOnly(text: string, rel: string): void {
  for (const found of text.matchAll(/\bfetch\s*\(\s*([^,\n)]+)/g)) {
    const arg = (found[1] ?? '').trim();
    assert.ok(arg.startsWith('\'/__api/') || arg.startsWith('"/__api/'), `non-loopback fetch() in ${rel}: ${arg}`);
  }
}

function assertKnownStorageKeys(text: string, rel: string): void {
  for (const found of text.matchAll(/localStorage\.setItem\s*\(\s*([^,\n)]+)/g)) {
    const rawKey = (found[1] ?? '').trim();
    const literal = /^['"]([^'"]+)['"]$/.exec(rawKey);
    assert.ok(literal, `non-literal localStorage.setItem key ${rawKey} in ${rel}`);
    assert.ok(ALLOWED_STORAGE_KEYS.has(literal[1] ?? ''), `unexpected localStorage key ${literal[1]} in ${rel}`);
  }
}

function assertStudioSourceStaysOffline(rel: string): void {
  const text = readRepoText(rel);
  for (const forbidden of FORBIDDEN_NETWORK_APIS) assert.ok(!text.includes(forbidden), `forbidden network API ${forbidden} in ${rel}`);
  assertLoopbackFetchOnly(text, rel);
  assert.doesNotMatch(text, /\.src\s*=\s*[^;\n]*(?:https?:|\/\/)/i, `external .src assignment in ${rel}`);
  assertKnownStorageKeys(text, rel);
}

test('studio js airgap network and storage static contract', () => {
  const studioSources = ['packages/cli/studio/index.html', ...listRepoFilesDeep('packages/cli/studio/js', /\.[jt]s$/)];
  for (const rel of studioSources) assertStudioSourceStaysOffline(rel);
});

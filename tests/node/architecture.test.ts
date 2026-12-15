import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import {
  SRC_TAURI,
  TAURI_SOURCES,
  joinedRustSources,
  listRepoFiles,
  listRepoFilesDeep,
  readRepoText,
  repoPath,
  sorted,
  assertInOrder,
  countOf,
  indexOrFail,
} from './desktop-helpers.ts';
import { capabilityPermissions, cargoTableKeys, tauriWithGlobalTauri } from './schemas/desktop.ts';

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
  if (existsSync(repoPath('tests/test.py'))) {
    assert.ok(readRepoText('tests/test.py').includes('os.environ["DOCKIT_BROWSER"] = str(REPO / "tests" / "no-browser-in-tests")'));
  }
  assert.equal(existsSync(repoPath(NO_BROWSER)), false);
  const tests = [...listRepoFiles('tests', /\.py$/), ...listRepoFilesDeep('tests/node', /\.[jt]s$/)];
  assert.deepEqual(tests.flatMap(linesThatLaunchABrowser), [], 'a test would start a real browser, which reaches the macOS keychain');
  assert.ok(readRepoText('tests/node/run.js').includes('export const NO_BROWSER = `${REPO}/tests/no-browser-in-tests`;'));
  assert.ok(readRepoText('tests/node/harness.js').includes('DOCKIT_BROWSER: FAKE_BROWSER'));
});

function dependencyTables(rel: string): Record<string, string[]> {
  const tables = [...cargoTableKeys(repoPath(rel))].filter(([header]) => header.toLowerCase().includes('dependencies') || header.toLowerCase().startsWith('[target.'));
  return Object.fromEntries(tables.map(([header, keys]) => [header, sorted(keys)]));
}

function assertTheWorkspaceForbidsUnsafe(): void {
  assert.match(readRepoText('Cargo.toml'), /^\[workspace\.lints\.rust\].*?^unsafe_code\s*=\s*"forbid"/ms);
  assert.deepEqual(dependencyTables('Cargo.toml'), {});
  assert.match(readRepoText('crates/dockit-core/Cargo.toml'), /^\[lints\]\s*\nworkspace\s*=\s*true\b/m);
  assert.deepEqual(
    dependencyTables('crates/dockit-core/Cargo.toml'),
    { '[dependencies]': ['serde', 'serde_json', 'url'] },
    'url is already in the desktop tree through tauri and parses external links strictly (#109)',
  );
}

function assertTheStudioDependencies(): void {
  const studioText = readRepoText(`${SRC_TAURI}/Cargo.toml`);
  assert.match(studioText, /^\[lints\]\s*\nworkspace\s*=\s*true\b/m);
  assert.deepEqual(
    dependencyTables(`${SRC_TAURI}/Cargo.toml`),
    {
      '[build-dependencies]': ['tauri-build'],
      '[dependencies]': ['dockit-core', 'tauri', 'tauri-plugin-dialog', 'tauri-plugin-opener'],
      '[target.\'cfg(target_os = "macos")\'.dependencies]': ['objc2-foundation'],
    },
    'tauri-plugin-opener hands a checked http(s) URL to the OS browser after a native confirm (#109); ' +
      'objc2-foundation, already in the tree through tauri, reads the macOS preferred languages safely (#114)',
  );
  assert.match(studioText, /^objc2-foundation = \{ version = "0\.3", default-features = false, features = \["std", "NSArray", "NSLocale", "NSString"\] \}$/m);
  assert.match(studioText, /^tauri\s*=\s*\{\s*version\s*=\s*"2",\s*features\s*=\s*\[\]\s*\}/m);
  assert.match(
    studioText,
    /^tauri-plugin-dialog = "2"$/m,
    'default features keep the GTK backend on Linux: rfd\'s zenity backend (`xdg-portal`) reports a dialog ' +
      'closed with Escape as the second custom button, which in the external-link confirm is 「開く」',
  );
  assert.match(studioText, /^tauri-plugin-opener = "2"$/m);
  assert.match(studioText, /^tauri-build\s*=\s*\{\s*version\s*=\s*"2",\s*features\s*=\s*\[\]\s*\}/m);
}

function assertOnlyRustCallsTheOpener(): void {
  assert.deepEqual(capabilityPermissions(repoPath(`${SRC_TAURI}/capabilities/default.json`)), [], NO_WEBVIEW_PERMISSION);
  assert.ok(!readRepoText(`${TAURI_SOURCES}/lib.rs`).includes('tauri_plugin_opener'), 'the opener is not registered as a plugin: Rust calls its free function');
  const rustSrc = joinedRustSources(TAURI_SOURCES, '\n');
  assert.deepEqual(rustSrc.match(/tauri_plugin_opener::\w+/g) ?? [], ['tauri_plugin_opener::open_url']);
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
  const start = indexOrFail(cmdSrc, 'pub async fn open_external_url(');
  const body = cmdSrc.slice(start, indexOrFail(cmdSrc, '\n}\n', start));
  assertInOrder(body, EXTERNAL_LINK_STEPS, 'check, then one dialog at a time, then ask, then open only on the open button');
  assert.ok(body.includes('let open_label = lang.text("desktop.dialog.external.open");'));
  assert.equal(countOf(body, 'open_in_browser('), 1);
}

test('external links open only after the rust check and a native confirm', () => {
  const cmdSrc = readRepoText(`${TAURI_SOURCES}/commands.rs`);
  assertTheConfirmComesBeforeTheOpen(cmdSrc);
  const opener = cmdSrc.slice(indexOrFail(cmdSrc, 'fn open_in_browser('));
  assert.ok(opener.slice(0, indexOrFail(opener, '\n}\n')).includes('tauri_plugin_opener::open_url(url.as_str(), None::<&str>)'));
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

test('clippy bans std env set var and remove var', () => {
  const clippyToml = readRepoText('clippy.toml');
  assert.ok(clippyToml.includes('std::env::set_var'));
  assert.ok(clippyToml.includes('std::env::remove_var'));
});

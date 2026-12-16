import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'vitest';
import { REPO, captured, readRepoText, runCommand, scratchDirectory } from './repository-helpers.ts';
import { environmentWith } from './schemas/repository-environment.ts';
import {
  cargoDenyFindings,
  clippyFindings,
  readToml,
  tomlStrings,
  tomlTable,
  tomlTables,
  tomlValue,
  type TomlTable,
  type ToolFinding,
} from './schemas/rust-tools.ts';

const FIXTURES = `${REPO}/tests/fixtures/rust-lints`;
const DESKTOP_CLIPPY = 'apps/desktop/src-tauri';
const SHIPPED_TARGETS = ['aarch64-apple-darwin', 'x86_64-apple-darwin', 'x86_64-unknown-linux-gnu', 'x86_64-pc-windows-msvc'];
const NETWORK_CRATES = [
  'socket2', 'mio', 'rustls', 'native-tls', 'openssl', 'openssl-sys', 'schannel', 'h2', 'httparse',
  'curl', 'curl-sys', 'hyper', 'reqwest', 'ureq', 'tauri-plugin-http', 'tauri-plugin-updater', 'tauri-plugin-shell',
];
const method = (name: string): string => `clippy::disallowed_methods use of a disallowed method \`${name}\``;
const type = (name: string): string => `clippy::disallowed_types use of a disallowed type \`${name}\``;
const EVERY_CRATE_REFUSES = [
  method('std::env::args'),
  method('std::env::args'),
  type('std::net::TcpListener'),
  type('std::net::UdpSocket'),
  type('std::net::TcpStream'),
  method('std::net::ToSocketAddrs::to_socket_addrs'),
  method('std::env::set_var'),
  method('std::env::remove_var'),
];
const THE_DESKTOP_ALSO_REFUSES = [
  type('std::fs::File'),
  method('std::fs::read_to_string'),
  method('std::fs::write'),
  type('std::fs::File'),
  method('std::path::Path::exists'),
  method('std::path::Path::read_dir'),
  method('tauri_plugin_opener::open_path'),
  method('tauri_plugin_opener::reveal_item_in_dir'),
  method('tauri_plugin_opener::reveal_items_in_dir'),
  method('tauri_plugin_opener::init'),
  type('tauri_plugin_opener::Builder'),
  type('tauri_plugin_opener::Opener'),
  type('tauri_plugin_opener::OpenerExt'),
  method('tauri_plugin_opener::OpenerExt::opener'),
];
const AIRGAP_FIXTURE_FINDINGS = [
  "banned crate 'curl = 0.0.0' is explicitly banned",
  "banned crate 'socket2 = 0.0.0' is explicitly banned",
  "feature-banned feature 'net' for crate 'tokio = 0.0.0' is explicitly denied",
];
const LINT_RUST = /^lint-rust: [^\n]*## [^\n]+\n(?:\t[^\n]*\n)*?\tcargo clippy --workspace --all-targets -- -D warnings\n\t@cargo deny --version [^\n]*\n\tcargo deny --locked check bans$/m;
const CARGO_DENY_VERSION = /^CARGO_DENY_VERSION := (\d+\.\d+\.\d+)$/m;
const CI_INSTALLS_CARGO_DENY = /\n {6}- name: Install cargo-deny\n {8}uses: taiki-e\/install-action@[0-9a-f]{40} # v[\d.]+\n {8}with:\n {10}tool: cargo-deny@(\S+)\n/g;
const TEST_RUST = /^test-rust: [^\n]*## [^\n]+\n\t@cargo nextest --version [^\n]*'\^cargo-nextest \$\(CARGO_NEXTEST_VERSION\) '[^\n]*\n\tcargo nextest run -p dockit-core$/m;
const CARGO_NEXTEST_VERSION = /^CARGO_NEXTEST_VERSION := (\d+\.\d+\.\d+)$/m;
const CI_INSTALLS_CARGO_NEXTEST = /\n {6}- name: Install cargo-nextest\n {8}uses: taiki-e\/install-action@[0-9a-f]{40} # v[\d.]+\n {8}with:\n {10}tool: cargo-nextest@(\S+)\n/g;
const DOCTEST = /^\s*\/\/[/!].*```/m;

function fixtureCopy(): string {
  const root = scratchDirectory();
  fs.cpSync(FIXTURES, root, { recursive: true });
  fs.copyFileSync(`${REPO}/rust-toolchain.toml`, path.join(root, 'rust-toolchain.toml'));
  return root;
}

const toolRuns = (root: string, argv: readonly string[]): boolean => runCommand('cargo', argv, { cwd: root }).status === 0;

function clippyWith(root: string, configDirectory: string): ToolFinding[] {
  const env = environmentWith({ CLIPPY_CONF_DIR: path.join(REPO, configDirectory), CARGO_TARGET_DIR: path.join(root, `target-${path.basename(configDirectory)}`) }, []);
  const argv = ['clippy', '--quiet', '--message-format=json', '--manifest-path', 'forbidden/Cargo.toml', '--', '-D', 'warnings'];
  const clippy = runCommand('cargo', argv, { cwd: root, env });
  assert.equal(clippy.status, 101, clippy.stderr);
  return clippyFindings(clippy.stdout);
}

function assertRefusesExactly(findings: readonly ToolFinding[], expected: readonly string[]): void {
  assert.deepEqual(new Set(findings.map(finding => finding.file)), new Set(['src/lib.rs']), 'the allowed calls and the opener stub stay clean');
  assert.deepEqual(findings.map(finding => `${finding.code} ${finding.message}`).sort(), [...expected].sort());
}

test('clippy refuses std env args sockets and name lookups everywhere, and file io and every opener call but open url in the desktop crate', context => {
  const root = fixtureCopy();
  context.skip(!toolRuns(root, ['clippy', '--version']), 'make lint-rust installs the pinned toolchain (rust-toolchain.toml)');
  assertRefusesExactly(clippyWith(root, DESKTOP_CLIPPY), [...EVERY_CRATE_REFUSES, ...THE_DESKTOP_ALSO_REFUSES]);
  assertRefusesExactly(clippyWith(root, '.'), EVERY_CRATE_REFUSES);
});

const disallowedPaths = (config: TomlTable, key: string): string[] => tomlTables(config, [key]).map(entry => String(tomlValue(entry, ['path'])));

test('the desktop clippy config keeps every rule of the root one, which clippy would otherwise drop for that crate', () => {
  const root = readToml(`${REPO}/clippy.toml`);
  const desktop = readToml(`${REPO}/${DESKTOP_CLIPPY}/clippy.toml`);
  for (const key of ['disallowed-methods', 'disallowed-types']) {
    const kept = new Set(disallowedPaths(desktop, key));
    assert.deepEqual(disallowedPaths(root, key).filter(name => !kept.has(name)), [], `${DESKTOP_CLIPPY}/clippy.toml ${key} drops a root entry`);
  }
  const settings = Object.keys(root).filter(key => !key.startsWith('disallowed-'));
  assert.deepEqual(settings.sort(), ['cognitive-complexity-threshold', 'excessive-nesting-threshold']);
  for (const key of settings) assert.equal(desktop[key], root[key], key);
});

function assertDenyTomlBansTheNetwork(): void {
  const deny = readToml(`${REPO}/deny.toml`);
  assert.deepEqual(tomlStrings(deny, ['graph', 'targets']), SHIPPED_TARGETS);
  assert.equal(tomlValue(deny, ['graph', 'exclude-dev']), true);
  const bans = tomlTable(deny, ['bans']);
  assert.deepEqual(tomlTables(bans, ['deny']).map(entry => tomlValue(entry, ['crate'])), NETWORK_CRATES);
  assert.deepEqual(tomlTables(bans, ['features']).map(entry => [tomlValue(entry, ['crate']), tomlStrings(entry, ['deny'])]), [['tokio', ['net']]]);
}

test('deny toml bans the network crates and tokio net on every shipped target, and make lint-rust and ci run the pinned cargo-deny', () => {
  assertDenyTomlBansTheNetwork();
  const make = readRepoText('Makefile');
  assert.match(make, LINT_RUST);
  const version = captured(make, CARGO_DENY_VERSION);
  const installs = [...readRepoText('.github/workflows/test.yml').matchAll(CI_INSTALLS_CARGO_DENY)].map(([, pinned = '']) => pinned);
  assert.deepEqual(installs, [version, version], 'the test job (for the cargo-deny fixture) and the rust-lint job install the cargo-deny make lint-rust asks for');
});

test('cargo-deny refuses a banned crate, a banned build dependency and tokio net, not a dev or another target dependency', context => {
  const root = fixtureCopy();
  context.skip(!toolRuns(root, ['deny', '--version']), 'make lint-rust names the cargo-deny to install');
  const argv = ['deny', '--format', 'json', '--config', `${REPO}/deny.toml`, '--manifest-path', 'airgap/Cargo.toml', 'check', 'bans'];
  const deny = runCommand('cargo', argv, { cwd: root });
  assert.notEqual(deny.status, 0, deny.stderr);
  assert.deepEqual(cargoDenyFindings(deny.stderr).map(finding => `${finding.code} ${finding.message}`).sort(), AIRGAP_FIXTURE_FINDINGS);
});

const nextestInstalls = (workflow: string): string[] => [...readRepoText(`.github/workflows/${workflow}`).matchAll(CI_INSTALLS_CARGO_NEXTEST)].map(([, pinned = '']) => pinned);

const rustSources = (directory: string): string[] => fs.readdirSync(path.join(REPO, directory), { recursive: true, encoding: 'utf-8' }).filter(name => name.endsWith('.rs')).map(name => path.join(directory, name));

test('make test-rust runs the pinned cargo-nextest on at most four test threads, ci installs it wherever make test-rust runs, and the crate has no doctest nextest would skip', () => {
  const make = readRepoText('Makefile');
  assert.match(make, TEST_RUST);
  const version = captured(make, CARGO_NEXTEST_VERSION);
  assert.deepEqual(nextestInstalls('test.yml'), [version], 'the rust-lint job, which runs make test-rust');
  assert.deepEqual(nextestInstalls('release.yml'), [version], 'the verify job, which runs make test-rust');
  const nextest = readToml(`${REPO}/.config/nextest.toml`);
  assert.equal(tomlValue(nextest, ['profile', 'default', 'test-threads']), 4);
  assert.deepEqual(rustSources('crates/dockit-core/src').filter(rel => DOCTEST.test(readRepoText(rel))), [], 'cargo nextest runs no doctest: add cargo test --doc to make test-rust first');
});

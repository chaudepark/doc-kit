import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { REPO, temporaryDirectory } from './run.js';
import { findForbiddenDeps, main as checkAirgap } from '../../scripts/check-airgap-deps.js';
import {
  ScriptExit,
  buildInfoPlist,
  formatMb,
  parsePlist,
  readTauriConfig,
  readWorkspaceVersion,
  serializePlist,
  verifyNoHostPathEmbedded,
} from '../../scripts/bundle-macos-app.js';
import { collectBundles, sanitizeAssetName, verifyNoHostPathEmbedded as verifyReleaseBinary } from '../../scripts/collect-release-assets.js';

const read = rel => fs.readFileSync(`${REPO}/${rel}`, 'utf-8');
const MAKEFILE = read('Makefile');
const TAURI_CONF = JSON.parse(read('apps/desktop/src-tauri/tauri.conf.json'));
const PLIST_HEAD = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
  '<plist version="1.0">',
];

const runScript = (name, args, cwd) => spawnSync(process.execPath, [`${REPO}/scripts/${name}`, ...args], { cwd, encoding: 'utf-8' });

test('bundle-macos-app takes the version from the cargo workspace, as tauri.conf.json has none', () => {
  assert.equal('version' in TAURI_CONF, false);
  const cargo = read('Cargo.toml');
  const workspace = /^version\s*=\s*"([^"]+)"/m.exec(cargo.slice(cargo.indexOf('[workspace.package]')))[1];
  assert.equal(readWorkspaceVersion(), workspace);

  const dir = temporaryDirectory();
  fs.writeFileSync(`${dir}/Cargo.toml`, '[package]\nversion = "9.9.9"\n\n[workspace.package]\nedition = "2021"\n  version = "1.2.3"\n');
  assert.equal(readWorkspaceVersion(`${dir}/Cargo.toml`), '1.2.3');
  fs.writeFileSync(`${dir}/Cargo.toml`, '[package]\nversion = "9.9.9"\n');
  assert.throws(() => readWorkspaceVersion(`${dir}/Cargo.toml`), /missing \[workspace\.package\]\.version/);
});

test('bundle-macos-app builds the info plist from tauri.conf.json and refuses a binary with the host path', () => {
  const tauriConf = readTauriConfig();
  const version = readWorkspaceVersion();
  const base = parsePlist(read('apps/desktop/src-tauri/Info.plist'));
  const merged = buildInfoPlist(base, tauriConf, version);
  assert.equal(merged.CFBundleName, tauriConf.productName);
  assert.equal(merged.CFBundleDisplayName, tauriConf.productName);
  assert.equal(merged.CFBundleIdentifier, tauriConf.identifier);
  assert.equal(merged.CFBundleVersion, version);
  assert.equal(merged.CFBundleShortVersionString, version);
  assert.equal(merged.LSMinimumSystemVersion, tauriConf.bundle.macOS.minimumSystemVersion);
  assert.deepEqual(merged.CFBundleDocumentTypes, base.CFBundleDocumentTypes, 'the base plist entries stay');
  assert.equal(buildInfoPlist({}, { productName: 'P', identifier: 'i' }, '1.0.0').LSMinimumSystemVersion, '10.15');

  const dir = temporaryDirectory();
  fs.writeFileSync(`${dir}/clean`, '\0binary-without-host-path\0');
  verifyNoHostPathEmbedded(`${dir}/clean`, REPO);
  fs.writeFileSync(`${dir}/dirty`, `\0${fs.realpathSync(REPO)}\0`);
  assert.throws(() => verifyNoHostPathEmbedded(`${dir}/dirty`, REPO), ScriptExit);
});

const PLIST_OF_EVERY_KIND = [
  ...PLIST_HEAD,
  '<dict>',
  '\t<key>a</key>',
  '\t<string>x &amp; &lt;y&gt;',
  'z</string>',
  '\t<key>b</key>',
  '\t<true/>',
  '\t<key>c</key>',
  '\t<array/>',
  '\t<key>d</key>',
  '\t<dict/>',
  '\t<key>e</key>',
  '\t<array>',
  '\t\t<integer>1</integer>',
  '\t\t<string>z</string>',
  '\t\t<false/>',
  '\t\t<dict>',
  '\t\t\t<key>k</key>',
  '\t\t\t<real>2.5</real>',
  '\t\t</dict>',
  '\t</array>',
  '</dict>',
  '</plist>',
  '',
].join('\n');

test('bundle-macos-app reads and writes info plist xml as plistlib did', () => {
  const value = { a: 'x & <y>\r\nz', b: true, c: [], d: {}, e: [1, 'z', false, { k: 2.5 }] };
  const xml = PLIST_OF_EVERY_KIND;
  assert.equal(serializePlist(value), xml);
  assert.deepEqual(parsePlist(xml), { ...value, a: 'x & <y>\nz' });
  assert.deepEqual(parsePlist(`${PLIST_HEAD.join('\n')}<!-- note --><dict><key>s</key><string/><key>t</key><string> &#38;&#x3c; </string></dict></plist>`), { s: '', t: ' &< ' });
  assert.throws(() => parsePlist(`${PLIST_HEAD.join('\n')}<data>AA==</data></plist>`), /unsupported plist element <data>/);

  const base = parsePlist(read('apps/desktop/src-tauri/Info.plist'));
  assert.equal(base.CFBundleAllowMixedLocalizations, true);
  assert.deepEqual(base.CFBundleDocumentTypes[0], {
    CFBundleTypeName: 'Folder',
    CFBundleTypeRole: 'Viewer',
    LSHandlerRank: 'Alternate',
    LSItemContentTypes: ['public.folder'],
  });
  assert.deepEqual(base.CFBundleDocumentTypes[1].CFBundleTypeExtensions, ['md', 'markdown']);
});

test('bundle-macos-app and collect-release-assets print sizes in mb rounded half to even as python did', () => {
  assert.equal(formatMb(0), '0.00');
  assert.equal(formatMb(131072), '0.12');
  assert.equal(formatMb(393216), '0.38');
  assert.equal(formatMb(5 * 1048576 + 1), '5.00');
  assert.equal(formatMb(1048576 * 2.5 + 6000), '2.51');
});

test('make app bundles with node after the custom-protocol build', () => {
  assert.match(MAKEFILE, /^app:.*\n\tcargo build --release -p doc-kit-studio --features tauri\/custom-protocol\n\t\$\(NODE\) scripts\/bundle-macos-app\.js$/m);
});

test('collect-release-assets sanitizes names and refuses a binary with the workspace path', () => {
  assert.equal(sanitizeAssetName('doc-kit Studio_0.9.0_aarch64.dmg'), 'doc-kit-studio_0.9.0_aarch64.dmg');
  assert.equal(sanitizeAssetName('doc-kit Studio_0.9.0_x64-setup.exe'), 'doc-kit-studio_0.9.0_x64-setup.exe');
  assert.equal(sanitizeAssetName('  A  (b)--c.deb '), 'a-b-c.deb');
  assert.throws(() => sanitizeAssetName(' () '), /invalid asset filename: ' \(\) '/);

  const root = temporaryDirectory();
  const bundleRoot = `${root}/target/release/bundle`;
  fs.mkdirSync(`${bundleRoot}/dmg`, { recursive: true });
  fs.writeFileSync(`${bundleRoot}/dmg/doc-kit Studio_0.9.0_aarch64.dmg`, 'dmg-payload');
  const collected = collectBundles(bundleRoot, ['dmg'], `${root}/out`);
  assert.deepEqual(collected.map(p => path.basename(p)), ['doc-kit-studio_0.9.0_aarch64.dmg']);
  assert.equal(fs.readFileSync(collected[0], 'utf-8'), 'dmg-payload');

  fs.writeFileSync(`${bundleRoot}/dmg/doc-kit  Studio_0.9.0_aarch64.dmg`, 'twin');
  assert.throws(() => collectBundles(bundleRoot, ['dmg'], `${root}/out2`), /duplicate sanitized asset filename: doc-kit-studio_0.9.0_aarch64.dmg/);
  assert.throws(() => collectBundles(bundleRoot, ['appimage'], `${root}/out3`), /unsupported bundle type: 'appimage'/);
  assert.throws(() => collectBundles(bundleRoot, ['deb'], `${root}/out4`), /expected at least one \*\.deb under /);
  assert.throws(() => collectBundles(`${root}/nowhere`, ['dmg'], `${root}/out5`), /missing bundle directory: /);

  fs.writeFileSync(`${root}/clean-bin`, '\0safe-release-binary\0');
  verifyReleaseBinary(`${root}/clean-bin`, root);
  fs.writeFileSync(`${root}/dirty-bin`, `\0${root}\0`);
  assert.throws(() => verifyReleaseBinary(`${root}/dirty-bin`, root), ScriptExit);
});

test('collect-release-assets collects the bundles and reads the macos version as the release workflow runs it', () => {
  const workspace = temporaryDirectory();
  const release = `${workspace}/target/aarch64-apple-darwin/release`;
  fs.mkdirSync(`${release}/bundle/dmg`, { recursive: true });
  fs.mkdirSync(`${release}/bundle/macos/doc-kit Studio.app/Contents`, { recursive: true });
  fs.writeFileSync(`${release}/doc-kit-studio`, '\0release\0');
  fs.writeFileSync(`${release}/bundle/dmg/doc-kit Studio_0.9.0_aarch64.dmg`, Buffer.alloc(131072));
  fs.writeFileSync(
    `${release}/bundle/macos/doc-kit Studio.app/Contents/Info.plist`,
    serializePlist({ CFBundleShortVersionString: '0.9.0', CFBundleVersion: '0.9.0' }),
  );
  const args = ['--bundles', ' dmg, ', '--rust-target', 'aarch64-apple-darwin', '--runner-os', 'macOS', '--workspace-root', workspace];
  const run = runScript('collect-release-assets.js', [...args, '--out-dir', 'assets'], workspace);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(
    run.stdout,
    'collected doc-kit-studio_0.9.0_aarch64.dmg (from doc-kit Studio_0.9.0_aarch64.dmg, 0.12 MB)\n'
      + 'macOS Info.plist: CFBundleShortVersionString=0.9.0 CFBundleVersion=0.9.0\n',
  );
  assert.deepEqual(fs.readdirSync(`${workspace}/assets`), ['doc-kit-studio_0.9.0_aarch64.dmg']);

  fs.writeFileSync(`${release}/doc-kit-studio`, `\0${workspace}/target\0`);
  const dirty = runScript('collect-release-assets.js', args, workspace);
  assert.equal(dirty.status, 1);
  assert.equal(dirty.stderr, `error: release binary ${release}/doc-kit-studio embeds workspace path (${workspace})\n`);

  const usage = runScript('collect-release-assets.js', ['--out-dir', 'x'], workspace);
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /^usage: collect-release-assets\.js /);
  assert.match(usage.stderr, /\ncollect-release-assets\.js: error: the following arguments are required: --bundles, --runner-os\n$/);

  const workflow = read('.github/workflows/release.yml');
  assert.match(workflow, /\n {10}node scripts\/collect-release-assets\.js \\\n {12}--bundles /);
});

test('check-airgap-deps names banned crates and tokio with net, and make lint-rust runs it', t => {
  const clean = 'doc-kit-studio v0.9.0\ntokio v1.54.1 bytes,default,fs,io-util,rt,rt-multi-thread,sync\ntauri v2.13.0 default\n';
  assert.deepEqual(findForbiddenDeps(clean, 'aarch64-apple-darwin'), []);
  const bad = 'doc-kit-studio v0.9.0\nsocket2 v0.5.7 all\ntokio v1.54.1 bytes,net,rt\nreqwest v0.12.0 default\n\n  tokio v1.54.1 net\n';
  assert.deepEqual(findForbiddenDeps(bad, 'x86_64-pc-windows-msvc'), [
    'x86_64-pc-windows-msvc:reqwest',
    'x86_64-pc-windows-msvc:socket2',
    'x86_64-pc-windows-msvc:tokio[net]',
  ]);
  assert.deepEqual(findForbiddenDeps('tokio v1.54.1\ntokio net\n', 't'), [], 'tokio without a feature list passes');

  const errors = t.mock.method(console, 'error', () => {});
  const targets = [];
  assert.equal(checkAirgap(target => (targets.push(target), clean)), 0);
  assert.deepEqual(targets, ['aarch64-apple-darwin', 'x86_64-apple-darwin', 'x86_64-unknown-linux-gnu', 'x86_64-pc-windows-msvc']);
  assert.equal(checkAirgap(target => (target.includes('windows') ? bad : 'openssl v0.10.0 default\n')), 1);
  assert.deepEqual(errors.mock.calls.map(call => call.arguments), [[
    "error: forbidden network/TLS crate or tokio/net feature in desktop dependency tree: ['aarch64-apple-darwin:openssl', "
      + "'x86_64-apple-darwin:openssl', 'x86_64-pc-windows-msvc:reqwest', 'x86_64-pc-windows-msvc:socket2', "
      + "'x86_64-pc-windows-msvc:tokio[net]', 'x86_64-unknown-linux-gnu:openssl']",
  ]]);

  assert.match(MAKEFILE, /^lint-rust:[^\n]*\n(?:\t[^\n]*\n)*?\t\$\(NODE\) scripts\/check-airgap-deps\.js$/m);
});

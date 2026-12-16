import assert from 'node:assert/strict';
import { type SpawnSyncReturns, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as plist from 'plist';
import { test } from 'vitest';
import {
  ScriptExit,
  buildAppPlist,
  formatMb,
  readTauriConfig,
  readWorkspaceVersion,
  serializePlist,
  verifyNoHostPathEmbedded,
} from '../../scripts/bundle-macos-app.ts';
import { collectBundles, sanitizeAssetName, verifyNoHostPathEmbedded as verifyReleaseBinary } from '../../scripts/collect-release-assets.ts';
import { REPO, temporaryDirectory } from './run.ts';
import { plistDicts, plistTexts, readPlistDict } from './schemas/release-plist.ts';
import { readJsonRecord } from './schemas/release-repo.ts';

const read = (rel: string): string => fs.readFileSync(`${REPO}/${rel}`, 'utf-8');
const MAKEFILE = read('Makefile');
const TAURI_CONF = readJsonRecord('apps/desktop/src-tauri/tauri.conf.json');
const INFO_PLIST = 'apps/desktop/src-tauri/Info.plist';
const PLIST_HEAD = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
  '<plist version="1.0">',
];

const runScript = (name: string, args: readonly string[], cwd: string): SpawnSyncReturns<string> => spawnSync(process.execPath, [`${REPO}/scripts/${name}`, ...args], { cwd, encoding: 'utf-8' });

test('bundle-macos-app takes the version from the cargo workspace, as tauri.conf.json has none', () => {
  assert.equal('version' in TAURI_CONF, false);
  const cargo = read('Cargo.toml');
  const workspace = /^version\s*=\s*"(?<version>[^"]+)"/m.exec(cargo.slice(cargo.indexOf('[workspace.package]')))?.groups?.['version'];
  assert.equal(readWorkspaceVersion(), workspace);
  const dir = temporaryDirectory();
  fs.writeFileSync(`${dir}/Cargo.toml`, '[package]\nversion = "9.9.9"\n\n[workspace.package]\nedition = "2021"\n  version = "1.2.3"\n');
  assert.equal(readWorkspaceVersion(`${dir}/Cargo.toml`), '1.2.3');
  fs.writeFileSync(`${dir}/Cargo.toml`, '[package]\nversion = "9.9.9"\n');
  assert.throws(() => readWorkspaceVersion(`${dir}/Cargo.toml`), /missing \[workspace\.package\]\.version/);
});

function assertAHostPathIsRefused(): void {
  const dir = temporaryDirectory();
  fs.writeFileSync(`${dir}/clean`, '\0binary-without-host-path\0');
  verifyNoHostPathEmbedded(`${dir}/clean`, REPO);
  fs.writeFileSync(`${dir}/dirty`, `\0${fs.realpathSync(REPO)}\0`);
  assert.throws(() => verifyNoHostPathEmbedded(`${dir}/dirty`, REPO), ScriptExit);
}

test('bundle-macos-app builds the info plist from tauri.conf.json and refuses a binary with the host path', () => {
  const tauriConf = readTauriConfig();
  const version = readWorkspaceVersion();
  const base = readPlistDict(INFO_PLIST);
  const merged = buildAppPlist(base, tauriConf, version);
  assert.deepEqual([merged['CFBundleName'], merged['CFBundleDisplayName'], merged['CFBundleIdentifier']], [tauriConf.productName, tauriConf.productName, tauriConf.identifier]);
  assert.deepEqual([merged['CFBundleVersion'], merged['CFBundleShortVersionString']], [version, version]);
  assert.equal(merged['LSMinimumSystemVersion'], tauriConf.bundle?.macOS?.minimumSystemVersion);
  assert.deepEqual(merged['CFBundleDocumentTypes'], base['CFBundleDocumentTypes'], 'the base plist entries stay');
  assert.equal(buildAppPlist({}, { productName: 'P', identifier: 'i' }, '1.0.0')['LSMinimumSystemVersion'], '10.15');
  assertAHostPathIsRefused();
});

const PLIST_OF_EVERY_KIND = [
  ...PLIST_HEAD,
  '\t<dict>',
  '\t\t<key>a</key>',
  '\t\t<string>x &amp; &lt;y&gt;&#xD;',
  'z</string>',
  '\t\t<key>b</key>',
  '\t\t<true/>',
  '\t\t<key>c</key>',
  '\t\t<array/>',
  '\t\t<key>d</key>',
  '\t\t<dict/>',
  '\t\t<key>e</key>',
  '\t\t<array>',
  '\t\t\t<integer>1</integer>',
  '\t\t\t<string>z</string>',
  '\t\t\t<false/>',
  '\t\t\t<dict>',
  '\t\t\t\t<key>k</key>',
  '\t\t\t\t<real>2.5</real>',
  '\t\t\t</dict>',
  '\t\t</array>',
  '\t</dict>',
  '</plist>',
  '',
].join('\n');

test('bundle-macos-app writes the info plist as the plist library builds it, tab-indented, and reads it back', () => {
  const value = { a: 'x & <y>\r\nz', b: true, c: [], d: {}, e: [1, 'z', false, { k: 2.5 }] };
  const xml = PLIST_OF_EVERY_KIND;
  assert.equal(serializePlist(value), xml);
  assert.deepEqual(plist.parse(xml), value, 'every kind of value the info plist holds survives the round trip');
  assert.deepEqual(plist.parse(`${PLIST_HEAD.join('\n')}<!-- note --><dict><key>s</key><string/><key>t</key><string> &#38;&#x3c; </string></dict></plist>`), { s: '', t: ' &< ' });
  const base = readPlistDict(INFO_PLIST);
  assert.equal(base['CFBundleAllowMixedLocalizations'], true);
  const [folder, markdown] = plistDicts(base['CFBundleDocumentTypes']);
  assert.deepEqual(folder, {
    CFBundleTypeName: 'Folder',
    CFBundleTypeRole: 'Viewer',
    LSHandlerRank: 'Alternate',
    LSItemContentTypes: ['public.folder'],
  });
  assert.deepEqual(plistTexts(markdown?.['CFBundleTypeExtensions']), ['md', 'markdown']);
});

test('bundle-macos-app and collect-release-assets print sizes in mb with two decimals', () => {
  assert.equal(formatMb(0), '0.00');
  assert.equal(formatMb(131072), '0.13');
  assert.equal(formatMb(393216), '0.38');
  assert.equal(formatMb(5 * 1048576 + 1), '5.00');
  assert.equal(formatMb(1048576 * 2.5 + 6000), '2.51');
});

test('make app bundles with node after the custom-protocol build', () => {
  assert.match(MAKEFILE, /^app:.*\n\tcargo build --release -p doc-kit-studio --features tauri\/custom-protocol\n\t\$\(NODE\) scripts\/bundle-macos-app\.ts$/m);
});

function assertTheNamesAreSanitized(): void {
  assert.equal(sanitizeAssetName('doc-kit Studio_0.9.0_aarch64.dmg'), 'doc-kit-studio_0.9.0_aarch64.dmg');
  assert.equal(sanitizeAssetName('doc-kit Studio_0.9.0_x64-setup.exe'), 'doc-kit-studio_0.9.0_x64-setup.exe');
  assert.equal(sanitizeAssetName('  A  (b)--c.deb '), 'a-b-c.deb');
  assert.throws(() => sanitizeAssetName(' () '), /invalid asset filename: " \(\) "/);
}

function assertTheBadBundlesAreRefused(root: string, bundleRoot: string): void {
  fs.writeFileSync(`${bundleRoot}/dmg/doc-kit  Studio_0.9.0_aarch64.dmg`, 'twin');
  assert.throws(() => collectBundles(bundleRoot, ['dmg'], `${root}/out2`), /duplicate sanitized asset filename: doc-kit-studio_0.9.0_aarch64.dmg/);
  assert.throws(() => collectBundles(bundleRoot, ['appimage'], `${root}/out3`), /unsupported bundle type: "appimage"/);
  assert.throws(() => collectBundles(bundleRoot, ['deb'], `${root}/out4`), /expected at least one \*\.deb under /);
  assert.throws(() => collectBundles(`${root}/nowhere`, ['dmg'], `${root}/out5`), /missing bundle directory: /);
}

function assertTheBundlesAreCollected(root: string): void {
  const bundleRoot = `${root}/target/release/bundle`;
  fs.mkdirSync(`${bundleRoot}/dmg`, { recursive: true });
  fs.writeFileSync(`${bundleRoot}/dmg/doc-kit Studio_0.9.0_aarch64.dmg`, 'dmg-payload');
  const collected = collectBundles(bundleRoot, ['dmg'], `${root}/out`);
  assert.deepEqual(collected.map(file => path.basename(file)), ['doc-kit-studio_0.9.0_aarch64.dmg']);
  assert.equal(fs.readFileSync(collected[0] ?? '', 'utf-8'), 'dmg-payload');
  assertTheBadBundlesAreRefused(root, bundleRoot);
}

test('collect-release-assets sanitizes names and refuses a binary with the workspace path', () => {
  assertTheNamesAreSanitized();
  const root = temporaryDirectory();
  assertTheBundlesAreCollected(root);
  fs.writeFileSync(`${root}/clean-bin`, '\0safe-release-binary\0');
  verifyReleaseBinary(`${root}/clean-bin`, root);
  fs.writeFileSync(`${root}/dirty-bin`, `\0${root}\0`);
  assert.throws(() => verifyReleaseBinary(`${root}/dirty-bin`, root), ScriptExit);
});

function aBuiltMacosRelease(workspace: string): string {
  const release = `${workspace}/target/aarch64-apple-darwin/release`;
  fs.mkdirSync(`${release}/bundle/dmg`, { recursive: true });
  fs.mkdirSync(`${release}/bundle/macos/doc-kit Studio.app/Contents`, { recursive: true });
  fs.writeFileSync(`${release}/doc-kit-studio`, '\0release\0');
  fs.writeFileSync(`${release}/bundle/dmg/doc-kit Studio_0.9.0_aarch64.dmg`, Buffer.alloc(131072));
  fs.writeFileSync(
    `${release}/bundle/macos/doc-kit Studio.app/Contents/Info.plist`,
    serializePlist({ CFBundleShortVersionString: '0.9.0', CFBundleVersion: '0.9.0' }),
  );
  return release;
}

function assertTheReleaseIsCollected(workspace: string, args: readonly string[]): void {
  const run = runScript('collect-release-assets.ts', [...args, '--out-dir', 'assets'], workspace);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(
    run.stdout,
    'collected doc-kit-studio_0.9.0_aarch64.dmg (from doc-kit Studio_0.9.0_aarch64.dmg, 0.13 MB)\n'
      + 'macOS Info.plist: CFBundleShortVersionString=0.9.0 CFBundleVersion=0.9.0\n',
  );
  assert.deepEqual(fs.readdirSync(`${workspace}/assets`), ['doc-kit-studio_0.9.0_aarch64.dmg']);
}

function assertTheUsageAndTheWorkflow(workspace: string): void {
  const usage = runScript('collect-release-assets.ts', ['--out-dir', 'x'], workspace);
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /^usage: collect-release-assets\.ts /);
  assert.match(usage.stderr, /\ncollect-release-assets\.ts: error: the following arguments are required: --bundles, --runner-os\n$/);
  const workflow = read('.github/workflows/release.yml');
  assert.match(workflow, /\n {10}node scripts\/collect-release-assets\.ts \\\n {12}--bundles /);
}

test('collect-release-assets collects the bundles and reads the macos version as the release workflow runs it', () => {
  const workspace = temporaryDirectory();
  const release = aBuiltMacosRelease(workspace);
  const args = ['--bundles', ' dmg, ', '--rust-target', 'aarch64-apple-darwin', '--runner-os', 'macOS', '--workspace-root', workspace];
  assertTheReleaseIsCollected(workspace, args);
  fs.writeFileSync(`${release}/doc-kit-studio`, `\0${workspace}/target\0`);
  const dirty = runScript('collect-release-assets.ts', args, workspace);
  assert.equal(dirty.status, 1);
  assert.equal(dirty.stderr, `error: release binary ${release}/doc-kit-studio embeds workspace path (${workspace})\n`);
  assertTheUsageAndTheWorkflow(workspace);
});

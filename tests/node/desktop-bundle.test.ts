import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeTarget } from './release-helpers.ts';
import { type PlistDict, plistDicts, plistText, plistTexts, readPlistDict } from './schemas/release-plist.ts';
import {
  type JsonRecord,
  optionalTextAt,
  parseJsonRecord,
  readJsonRecord,
  readRepoText,
  recordAt,
  recordsAt,
  repoFileExists,
  textAt,
  textsAt,
} from './schemas/release-repo.ts';

const TAURI = 'apps/desktop/src-tauri';
const ICONS = ['32x32.png', '128x128.png', '128x128@2x.png', 'icon.ico', 'icon.icns'];

const documentTypesByName = (plist: PlistDict): Map<string | undefined, PlistDict> =>
  new Map(plistDicts(plist['CFBundleDocumentTypes']).map(entry => [plistText(entry['CFBundleTypeName']), entry]));

function assertTheDocumentTypeMatches(entry: PlistDict | undefined, association: JsonRecord): void {
  const name = textAt(association, 'name');
  assert.ok(entry, `Info.plist missing CFBundleDocumentTypes entry for ${name}`);
  assert.equal(plistText(entry['CFBundleTypeRole']), textAt(association, 'role'));
  assert.equal(plistText(entry['LSHandlerRank']), textAt(association, 'rank'));
  assert.deepEqual(plistTexts(entry['CFBundleTypeExtensions']), textsAt(association, 'ext'));
  assert.deepEqual(plistTexts(entry['LSItemContentTypes']), textsAt(association, 'contentTypes'));
}

test('info plist matches tauri file associations and retains folder', () => {
  const tauriConf = readJsonRecord(`${TAURI}/tauri.conf.json`);
  const byName = documentTypesByName(readPlistDict(`${TAURI}/Info.plist`));
  const folder = byName.get('Folder');
  assert.ok(folder, 'Info.plist keeps the Folder document type');
  assert.ok((plistTexts(folder['LSItemContentTypes']) ?? []).includes('public.folder'));
  for (const association of recordsAt(recordAt(tauriConf, 'bundle'), 'fileAssociations')) {
    assertTheDocumentTypeMatches(byName.get(textAt(association, 'name')), association);
  }
});

test('makefile app target uses custom protocol', () => {
  assert.ok(makeTarget(readRepoText('Makefile'), 'app').includes('--features tauri/custom-protocol'));
});

test('tauri bundle targets and adhoc signing', () => {
  const bundle = recordAt(readJsonRecord(`${TAURI}/tauri.conf.json`), 'bundle');
  assert.deepEqual(textsAt(bundle, 'targets'), ['dmg', 'nsis', 'deb', 'rpm']);
  assert.equal(
    optionalTextAt(recordAt(bundle, 'macOS'), 'signingIdentity'),
    '-',
    'intentional tripwire: update this assertion and the docs when switching from ad-hoc signing to Developer ID',
  );
});

function cspDirectives(csp: string): Map<string, string[]> {
  const parts = csp.split(';').map(part => part.trim()).filter(part => part !== '');
  return new Map(parts.map(part => part.split(/\s+/)).map(([directive = '', ...sources]) => [directive, sources]));
}

function assertTheCspAllowsNoRemoteCode(security: JsonRecord): void {
  assert.deepEqual(textsAt(security, 'dangerousDisableAssetCspModification'), ['style-src']);
  const directives = cspDirectives(textAt(security, 'csp'));
  assert.deepEqual(directives.get('frame-src'), ["'none'"]);
  const scriptSources = directives.get('script-src') ?? [];
  for (const forbidden of ["'unsafe-eval'", 'http:', 'https:', '*']) assert.ok(!scriptSources.includes(forbidden), forbidden);
}

test('desktop tauri security csp and bundle assets', () => {
  assert.ok(repoFileExists(`${TAURI}/tauri.conf.json`));
  const configText = readRepoText(`${TAURI}/tauri.conf.json`);
  for (const part of ['doc-kit Studio', "default-src 'none'", 'connect-src ipc: http://ipc.localhost']) assert.ok(configText.includes(part), part);
  assertTheCspAllowsNoRemoteCode(recordAt(recordAt(parseJsonRecord(configText, 'tauri.conf.json'), 'app'), 'security'));
  const libRs = readRepoText(`${TAURI}/src/lib.rs`);
  assert.ok(libRs.includes('.on_navigation('));
  assert.ok(libRs.includes('is_allowed_webview_navigation('));
  assert.ok(repoFileExists(`${TAURI}/Info.plist`));
  assert.ok(readRepoText(`${TAURI}/Info.plist`).includes('public.folder'));
  for (const icon of ICONS) assert.ok(repoFileExists(`${TAURI}/icons/${icon}`), `missing desktop icon ${icon}`);
});

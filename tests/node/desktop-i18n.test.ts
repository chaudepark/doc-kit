import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CORE_SOURCES,
  SRC_TAURI,
  TAURI_SOURCES,
  assertInOrder,
  catalogOf,
  collapsedWhitespace,
  i18nCatalogs,
  joinedRustSources,
  readRepoText,
  repoPath,
  rustSources,
  sorted,
  withoutWhitespace,
} from './desktop-helpers.ts';
import { ipcArgumentKeys, nativeMenu } from './desktop-ipc-helpers.ts';
import { JAPANESE_TEXT, userFacingRustLiterals } from './desktop-rust-literals.ts';
import { rustFunction } from './rust-syntax.ts';
import { plistTopLevel } from './schemas/desktop.ts';

const LITERAL_SCAN_SAMPLE = [
  'fn a() -> &\'static str { let q = \'"\'; let c = \'{\'; "ファイル" }\n',
  'fn b() { let _s = r#"Raw text with "quotes" inside"#; let _s = "CmdOrCtrl+Shift+O"; }\n',
  'fn c() { let _s = "Line one \\\n    and more"; let _s = "{}: {e}"; let _s = "doc-kit"; }\n',
  'fn d() { x.expect("error while building"); let _s = "desktop.menu.file-new"; }\n',
  '#[cfg(test)]\nmod tests {\n    fn t() { let _s = "未保存"; if x { let _s = "no such key"; } }\n}\n',
  'fn e() { let _s = "Access denied: outside"; }\n',
  'fn f<\'a>(x: &\'a str) -> &\'a str { /* /* */ let _s = "Hidden in a comment"; */ let _c = \'}\'; x }\n',
  'fn g() { let _s = "Shown after a nested comment"; panic!("never shown here"); }\n',
].join('');

test('the rust literal scan finds japanese and english prose outside test modules issue 114', () => {
  assert.deepEqual(userFacingRustLiterals(LITERAL_SCAN_SAMPLE), [
    [1, 'ファイル'],
    [2, 'Raw text with "quotes" inside'],
    [3, 'Line one and more'],
    [10, 'Access denied: outside'],
    [12, 'Shown after a nested comment'],
  ]);
});

const hardCodedText = (rel: string): string[] => userFacingRustLiterals(readRepoText(rel)).map(([line, text]) => `${rel}:${line}: ${JSON.stringify(text)}`);

test('desktop rust ui has no hard coded user facing text issue 114', () => {
  const found = [...rustSources(TAURI_SOURCES), ...rustSources(CORE_SOURCES)].flatMap(hardCodedText);
  assert.deepEqual(found, [], 'menus, dialogs and errors take their text from packages/cli/i18n/*.json');
});

test('every desktop catalog key the rust code names exists in every catalog issue 114', () => {
  const rust = `${joinedRustSources(TAURI_SOURCES, '\n')}\n${joinedRustSources(CORE_SOURCES, '\n')}`;
  const named = new Set([...rust.matchAll(/"(desktop\.[a-z0-9.-]+)"/g)].map(found => found[1] ?? ''));
  assert.ok(named.size > 20);
  for (const key of nativeMenu().keys) named.add(key);
  for (const [lang, catalog] of i18nCatalogs()) {
    assert.deepEqual(sorted([...named].filter(key => !(key in catalog))), [], `${lang}.json lacks keys the desktop names`);
  }
  const unused = sorted(Object.keys(catalogOf('en')).filter(key => key.startsWith('desktop.') && !named.has(key)));
  assert.deepEqual(unused, [], 'a desktop.* key nobody reads');
});

function assertTheMenuShape(): void {
  const menu = nativeMenu();
  assert.ok(menu.items.size >= 25);
  assert.equal(menu.predefined.length, menu.flat.split('PredefinedMenuItem::').length - 1, 'every OS-provided item gets catalog text');
  assert.ok(menu.predefined.length >= 13);
  assert.deepEqual(sorted(menu.titles), ['edit', 'file', 'help', 'view', 'window']);
  assert.equal(menu.flat.split('SubmenuBuilder::new(').length - 1, menu.titles.length + 1, 'the app menu alone carries the app\'s own name');
  assert.ok(menu.flat.includes('SubmenuBuilder::new(app,app_name(app))'));
  for (const [fnName, key] of menu.predefined) assert.equal(key, fnName.replace(/[_]/g, '-'), `PredefinedMenuItem::${fnName} reads its own key`);
}

function assertTheMenuReadsTheCatalogs(): void {
  const menu = nativeMenu();
  assert.ok(menu.flat.includes('letlabel=lang.fill(&format!("desktop.menu.{id}"),&[("app",&app_name(app))]);letmutb=MenuItemBuilder::with_id(id,label);'));
  assert.ok(menu.flat.includes('lang.fill(&format!("desktop.menu.predefined.{name}"),&[("app",&app_name(app))],)'));
  assert.ok(menu.flat.includes('lang.text(&format!("desktop.menu.title.{name}"))'));
}

test('every native menu item title and os item reads from the catalogs in every language issue 114', () => {
  assertTheMenuShape();
  assertTheMenuReadsTheCatalogs();
  const { keys } = nativeMenu();
  const catalogs = i18nCatalogs();
  assert.deepEqual(sorted(catalogs.keys()), ['en', 'ja']);
  for (const [lang, catalog] of catalogs) {
    assert.deepEqual(keys.filter(key => (catalog[key] ?? '').trim() === ''), [], `${lang}.json lacks native menu text`);
  }
  for (const key of keys) {
    assert.match(catalogOf('ja')[key] ?? '', JAPANESE_TEXT, `ja.json ${key} is Japanese`);
    assert.doesNotMatch(catalogOf('en')[key] ?? '', JAPANESE_TEXT, `en.json ${key} is English`);
  }
});

function assertTheOsLocaleChoosesTheLanguage(libSrc: string): void {
  const localeSrc = collapsedWhitespace(readRepoText(`${TAURI_SOURCES}/locale.rs`));
  assert.ok(libSrc.includes('.manage(LanguageSetting::new(locale::os_language()))'));
  assert.ok(withoutWhitespace(libSrc).includes('menu::build_app_menu(app.handle(),app.state::<LanguageSetting>().get())?'));
  assert.ok(
    localeSrc.includes('#[cfg(target_os = "macos")] fn os_locale_tags() -> Vec<String> { objc2_foundation::NSLocale::preferredLanguages() .iter()'),
  );
  assert.ok(localeSrc.includes('#[cfg(not(target_os = "macos"))] fn os_locale_tags() -> Vec<String> { Vec::new() }'));
  assert.ok(localeSrc.includes('Language::negotiate( os_locale_tags() .into_iter() .chain(locale_tags_from_env(|name| std::env::var(name).ok())), )'));
}

function assertSetLanguageRebuildsTheMenus(cmdSrc: string): void {
  const setLanguage = rustFunction(cmdSrc, 'set_language');
  assert.ok(setLanguage.isAsync && setLanguage.attributes.includes('#[tauri::command]'), 'Studio tells Rust its language through set_language');
  assert.equal(setLanguage.returnType, 'Result<(), String>');
  assert.deepEqual(sorted(ipcArgumentKeys(setLanguage)), ['lang']);
  assertInOrder(setLanguage.body, ['Language::named(&lang)', '.set(language)', 'build_app_menu(&app, language)', '.set_menu(']);
}

test('the desktop language follows the os locale and studio set language rebuilds the menus issue 114', () => {
  const libSrc = readRepoText(`${TAURI_SOURCES}/lib.rs`);
  const cmdSrc = readRepoText(`${TAURI_SOURCES}/commands.rs`);
  assertTheOsLocaleChoosesTheLanguage(libSrc);
  assertSetLanguageRebuildsTheMenus(cmdSrc);
  for (const call of ['discard_prompt(', 'handle_quit_request', 'handle_close_request']) assert.ok((libSrc + cmdSrc).includes(call), call);
  assert.ok(!(libSrc + cmdSrc).includes('"doc-kit Studio"'), 'dialog titles read the product name from tauri.conf.json');
  const plist = plistTopLevel(repoPath(`${SRC_TAURI}/Info.plist`));
  assert.equal(
    plist.get('CFBundleAllowMixedLocalizations'),
    true,
    'AppKit\'s own menu items (Close All, Start Dictation, Emoji & Symbols) and panels follow the OS language',
  );
  assert.ok(!plist.has('CFBundleLocalizations'), 'a new catalog in packages/cli/i18n needs no Info.plist edit');
});

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'vitest';
import { runInContext } from 'node:vm';
import { ENHANCE_JS, readerTextByPageLanguage, withReaderText } from '../../packages/cli/cli/page.ts';
import { classicScriptSource } from '../../packages/cli/cli/studio-scripts.ts';
import { type Finding, compileMd, diagnoseMd, findingMessage, findingText, newDocumentTemplate } from '../../packages/cli/studio/js/compiler.ts';
import { i18nLanguageFor, i18nLanguages, i18nText } from '../../packages/cli/studio/js/i18n.ts';
import { isUserFacingText, jsStringLiteralsOf, userFacingLiterals } from './i18n-scan.ts';
import { pageScriptFiles, pageScriptSources } from './page-script.ts';
import { REPO, temporaryDirectory } from './run.ts';
import { newWindow } from './studio-dom.ts';
import { PAGE_SCRIPT_DIR } from '../../scripts/minify-js.ts';
import { type CatalogRecord, type PageReaderText, type ReaderTextData, pageReaderText, readCatalogRecord, readerTextData } from './schemas/i18n-catalogs.ts';
import { pathOnly } from './schemas/run-environment.ts';

const I18N_DIR = `${REPO}/packages/cli/i18n`;
const PLACEHOLDER = /\{(\w+)\}/g;
const readCatalog = (lang: string): CatalogRecord => readCatalogRecord(`${I18N_DIR}/${lang}.json`);
const catalogLanguages = (): string[] => fs.readdirSync(I18N_DIR).filter(name => name.endsWith('.json')).map(name => name.slice(0, -'.json'.length)).sort();
const placeholders = (text: unknown): string[] => [...new Set([...String(text).matchAll(PLACEHOLDER)].map(([, name = '']) => name))].sort();
const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
const HTML_SPECIALS = /[<>&"]/;
const READER_TEXT_KEYS = ['switchToDark', 'switchToLight', 'hideDeepBlock', 'showDeepBlock', 'readingTime', 'simpleViewNotice', 'fullViewNotice', 'listen', 'stopListening', 'speechLang', 'noSearchMatches', 'copied', 'checklistProgress', 'speechSlow', 'speechNormal', 'speechFast', 'searchMatches', 'speechThen'];
const readerTextsOf = (catalog: CatalogRecord): Record<string, unknown> => Object.fromEntries(READER_TEXT_KEYS.map(key => [key, catalog[`page.reader.${key}`]]));
const shippedReaderText = (): ReaderTextData => readerTextData(readerTextByPageLanguage().slice(1, -1).replace(/\\(.)/g, (_whole, escaped: string) => (escaped === 'n' ? '\n' : escaped)));
const READER_TEXT_MODULES = ['dom', 'schemas/page-data', 'schemas/reader-text', 'reader-text'];
const pageReaderTextIn = (lang: string): PageReaderText => {
  const modules = READER_TEXT_MODULES.map(name => classicScriptSource(stripTypeScriptTypes(fs.readFileSync(`${PAGE_SCRIPT_DIR}/${name}.ts`, 'utf-8'))));
  const view = newWindow();
  view.document.documentElement.lang = lang;
  const found: unknown = runInContext(withReaderText(`${modules.join('\n')}\n({ readerText, filledReaderText });`), view);
  return pageReaderText(found);
};

const EVERY_FINDING: readonly Finding[] = [
  { code: 'summary', line: 1 },
  { code: 'heading', line: 2, from: 1, to: 3, text: 'Setup' },
  { code: 'section', line: 3, title: 'Setup' },
  { code: 'paragraph', line: 4 },
  { code: 'alt', line: 5 },
  { code: 'glossary', line: 6, terms: [{ term: 'AWS', count: 3 }, { term: 'API', count: 2 }], glossaryLine: null },
  { code: 'depth', line: 7, title: 'Setup' },
  { code: 'depth', line: 7, title: '' },
  { code: 'template', line: 8, text: 'x'.repeat(60) },
  { code: 'long-item', line: 9, width: 700 },
  { code: 'glossary', line: 2, terms: [{ term: 'OIDC', count: 1 }], glossaryLine: 9, inKeyPlaces: true },
  { code: 'two-meanings', line: 10, term: 'IAP', first: 'Identity-Aware Proxy', firstLine: 4, second: 'In-App Purchase' },
];

test('english is the base catalog and japanese ships with it', () => {
  assert.deepEqual(catalogLanguages(), ['en', 'ja']);
  assert.deepEqual(i18nLanguages(), catalogLanguages(), 'the lookup loads every catalog file in packages/cli/i18n');
  assert.equal(readCatalog('en')['language.name'], 'English');
  assert.equal(readCatalog('ja')['language.name'], '日本語');
});

function assertTheKeysAndPlaceholdersOfEnglish(lang: string, english: CatalogRecord): void {
  const catalog = readCatalog(lang);
  const keys = Object.keys(catalog);
  assert.deepEqual(keys, [...keys].sort(), `${lang}.json keeps its keys sorted`);
  assert.deepEqual(keys.filter(key => !Object.hasOwn(english, key)), [], `${lang}.json has keys en.json lacks`);
  assert.deepEqual(Object.keys(english).filter(key => !Object.hasOwn(catalog, key)), [], `${lang}.json lacks keys en.json has`);
  for (const key of keys) {
    const text = catalog[key];
    assert.ok(typeof text === 'string', `${lang}.json ${key} is text`);
    assert.notEqual(text.trim(), '', `${lang}.json ${key} is not empty`);
    assert.deepEqual(placeholders(text), placeholders(english[key]), `${lang}.json ${key} uses the placeholders of en.json`);
  }
}

test('every catalog has exactly the keys and placeholders of en.json', () => {
  const english = readCatalog('en');
  for (const lang of catalogLanguages()) assertTheKeysAndPlaceholdersOfEnglish(lang, english);
});

test('the parity check fails on a missing key, an extra key and a different placeholder', () => {
  const differences = (base: Readonly<Record<string, string>>, other: Readonly<Record<string, string>>): string[] => [
    ...Object.keys(base).filter(key => !Object.hasOwn(other, key)).map(key => `missing ${key}`),
    ...Object.keys(other).filter(key => !Object.hasOwn(base, key)).map(key => `extra ${key}`),
    ...Object.keys(base).filter(key => Object.hasOwn(other, key) && placeholders(base[key]).join() !== placeholders(other[key]).join()).map(key => `placeholders ${key}`),
  ];
  const english = { a: 'A {n}', b: 'B' };
  assert.deepEqual(differences(english, { a: 'あ {n}', b: 'い' }), []);
  assert.deepEqual(differences(english, { a: 'あ {n}' }), ['missing b']);
  assert.deepEqual(differences(english, { a: 'あ {n}', b: 'い', c: 'う' }), ['extra c']);
  assert.deepEqual(differences(english, { a: 'あ {count}', b: 'い' }), ['placeholders a']);
});

test('page text in the catalogs is safe to put into html as it is', () => {
  for (const lang of catalogLanguages()) {
    const catalog = readCatalog(lang);
    for (const [key, text] of Object.entries(catalog).filter(([name]) => name.startsWith('page.'))) assert.doesNotMatch(String(text), HTML_SPECIALS, `${lang}.json ${key}`);
  }
});

test('the lookup picks the first language that has a catalog and falls back to english', () => {
  assert.equal(i18nLanguageFor(['ja-JP', 'en-US']), 'ja');
  assert.equal(i18nLanguageFor(['fr-FR', 'ja']), 'ja');
  assert.equal(i18nLanguageFor(['ja_JP.UTF-8']), 'ja');
  assert.equal(i18nLanguageFor(['EN-gb']), 'en');
  assert.equal(i18nLanguageFor(['fr-FR', 'de']), 'en');
  assert.equal(i18nLanguageFor(['C', 'POSIX']), 'en');
  assert.equal(i18nLanguageFor([]), 'en');
  assert.equal(i18nLanguageFor(undefined), 'en');
});

test('the lookup fills placeholders and keeps unknown ones', () => {
  assert.equal(i18nText('en', 'page.chrome.readingTime', { mins: 3 }), '~3 min read');
  assert.equal(i18nText('ja', 'page.chrome.readingTime', { mins: 3 }), '約 3 分で読めます');
  assert.equal(i18nText('fr', 'page.chrome.readingTime', { mins: 3 }), '~3 min read', 'a language without a catalog reads english');
  assert.equal(i18nText('en', 'page.chrome.readingTime'), '~{mins} min read');
  assert.equal(i18nText('en', 'finding.line', { what: '{fix}', fix: 'x' }), '{fix}: x', 'a value is not filled again');
  assert.throws(() => i18nText('en', 'no.such.key'), RangeError);
});

test('a generated page takes its reader text from the document language', () => {
  const page = (markdown: string, lang: string): boolean => compileMd(markdown, 'doc.md', { kitJs: ENHANCE_JS }).fullHtml.includes(i18nText(lang, 'page.chrome.searchPage'));
  const english = '# Guide\n\n## Setup\n\nInstall the tool and run it.\n\n## Use\n\nOpen a file.\n';
  const japanese = '# ガイド\n\n## 準備\n\nツールを入れて動かします。\n\n## 使う\n\nファイルを開きます。\n';
  assert.ok(page(english, 'en'));
  assert.ok(page(japanese, 'ja'));
  assert.ok(page(`---\nlang: ja\n---\n${english}`, 'ja'), 'lang: in the frontmatter names the language');
  assert.ok(page(`---\nlang: fr\n---\n${english}`, 'en'), 'a language without a catalog reads english');
  assert.ok(page(`---\nlang: ja-JP\n---\n${english}`, 'en'), 'the page chrome matches the lang value as written');
});

test('the page script holds the reader text of every catalog and chooses it by the page lang', () => {
  assert.equal(ENHANCE_JS.split(readerTextByPageLanguage()).length, 2, 'the shipped page script holds the reader text once');
  assert.match(pageScriptSources(), /^const READER_TEXT_JSON='__READER_TEXT__';$/m);
  assert.ok(!ENHANCE_JS.includes('__READER_TEXT__'));
  assert.match(readerTextByPageLanguage(), /^'\{.*\}'$/, 'the reader text is data, a string literal of JSON the page schema module parses and checks');
  assert.doesNotMatch(readerTextByPageLanguage(), /\n/, 'the reader text ships on one line, like the minified script around it');
  const shipped = shippedReaderText();
  assert.deepEqual(Object.keys(shipped.byLanguage), catalogLanguages().filter(name => name !== 'en'));
  for (const lang of catalogLanguages().filter(name => name !== 'en')) assert.deepEqual(shipped.byLanguage[lang], readerTextsOf(readCatalog(lang)), lang);
  assert.deepEqual(shipped.fallback, readerTextsOf(readCatalog('en')));
  assert.equal(shipped.byLanguage['ja']?.['checklistProgress'], '{done} / {total} 完了');
});

const FILLED: ReadonlyMap<string, Readonly<Record<string, unknown>>> = new Map([['readingTime', { mins: '3' }], ['simpleViewNotice', { foldedCount: 4 }], ['checklistProgress', { done: 2, total: 5 }], ['searchMatches', { count: 7 }]]);

function assertTheReaderTextOf(lang: string): void {
  const { readerText, filledReaderText } = pageReaderTextIn(lang);
  for (const key of READER_TEXT_KEYS) {
    const values = FILLED.get(key);
    const shown = values ? filledReaderText(key, values) : readerText(key);
    assert.equal(shown, i18nText(lang, `page.reader.${key}`, values ?? {}), `${lang} ${key}`);
  }
}

test('the page script reads the reader text of the page lang as written, else english, and fills its placeholders', () => {
  for (const lang of [...catalogLanguages(), 'fr', 'ja-JP', 'JA', '']) assertTheReaderTextOf(lang);
  assert.equal(pageReaderTextIn('ja').filledReaderText('checklistProgress', { done: 2, total: 5 }), '2 / 5 完了');
  assert.equal(pageReaderTextIn('ja-JP').filledReaderText('readingTime', { mins: '3' }), '~3 min read');
});

test('dockit new writes the template of the language from the catalog', () => {
  for (const lang of catalogLanguages()) assert.equal(newDocumentTemplate(lang), readCatalog(lang)['template.newDocument']);
  assert.equal(newDocumentTemplate('fr'), readCatalog('en')['template.newDocument']);
  for (const lang of catalogLanguages()) assert.ok(diagnoseMd(newDocumentTemplate(lang)).findings.some(finding => finding.code === 'template'), `${lang} template text is recognised as left over`);
});

function findingAt(index: number): Finding {
  const finding = EVERY_FINDING[index];
  if (finding === undefined) throw new RangeError(`no finding ${index}`);
  return finding;
}

test('every finding reads in every catalog from the same structured object', () => {
  for (const lang of catalogLanguages()) {
    for (const finding of EVERY_FINDING) {
      const { what, fix } = findingText(lang, finding);
      assert.doesNotMatch(`${what} ${fix}`, PLACEHOLDER, `${lang} ${finding.code}`);
      assert.equal(findingMessage(lang, finding), i18nText(lang, 'finding.line', { what, fix }));
    }
  }
  assert.equal(findingMessage('en', findingAt(5)), 'frequent terms a newcomer may not know are not explained: AWS (3x), API (2x); define them in :::glossary');
  assert.equal(findingText('ja', findingAt(1)).what, '見出し階層が飛んでいます（h1 → h3: Setup）。');
  assert.equal(findingText('ja', findingAt(11)).what, 'IAP が 2 つの意味で使われています（4 行目「Identity-Aware Proxy」と 10 行目「In-App Purchase」）。');
});

test('adding a language is a new catalog file and nothing else', () => {
  const copy = temporaryDirectory('dockit-i18n-');
  fs.cpSync(`${REPO}/packages/cli`, `${copy}/packages/cli`, { recursive: true });
  const german = { ...readCatalog('en'), 'language.name': 'Deutsch', 'page.chrome.searchPage': 'Seite durchsuchen (/)', 'page.reader.copied': 'Kopiert' };
  fs.writeFileSync(`${copy}/packages/cli/i18n/de.json`, JSON.stringify(german, null, 2));
  fs.writeFileSync(`${copy}/guide.md`, '---\nlang: de\n---\n# Anleitung\n\n## Vorbereitung\n\nText.\n\n## Nutzung\n\nText.\n');
  const result = spawnSync(process.execPath, [`${copy}/packages/cli/bin/dockit.ts`, 'html', `${copy}/guide.md`], { cwd: copy, env: { ...pathOnly(), CI: '1' }, encoding: 'utf-8' });
  assert.equal(result.status, 0, result.stderr);
  const page = fs.readFileSync(`${copy}/guide.html`, 'utf-8');
  assert.ok(page.includes('placeholder="Seite durchsuchen (/)"'), 'the page chrome reads the new catalog');
  assert.ok(page.includes('"de":{"switchToDark":"Dark"') && page.includes('"copied":"Kopiert"'), 'the page script reads the new catalog');
});

test('the string scanner finds japanese and english sentences but not markup', () => {
  const literals = jsStringLiteralsOf('sample.js', "const a = 'Saved the file'; const b = `<div class=\"x\">${n}</div>`; const r = /it's/; // 'not this'\nconst c = \"保存しました\";");
  assert.deepEqual(literals.map(literal => literal.text), ['Saved the file', '<div class="x">{}</div>', '保存しました']);
  assert.equal(isUserFacingText('file not found: {}'), true);
  assert.equal(isUserFacingText('<button type="button" class="dk-btn">{}</button>'), false);
  assert.equal(isUserFacingText('Aacute aacute Acirc acirc acute AElig aelig Agrave agrave AMP amp Aring aring Atilde atilde Auml auml brvbar Ccedil ccedil'), false, 'a long list of names is data');
});

test('the string scanner reads strings as the parser does: unicode escapes, a division and a line continuation hide nothing', () => {
  const textsIn = (source: string): string[] => jsStringLiteralsOf('sample.js', source).map(literal => literal.text);
  assert.deepEqual(textsIn("const msg = '\\u4fdd\\u5b58\\u3057\\u307e\\u3057\\u305f';"), ['保存しました']);
  assert.deepEqual(textsIn("let i = 0; i++ / 2; const msg = 'Saved the file';"), ['Saved the file']);
  assert.deepEqual(textsIn("const msg = 'Saved \\\nthe file';"), ['Saved the file']);
  assert.deepEqual(textsIn('const msg = `Saved ${name}\\u3002`;'), ['Saved {}。']);
});

test('generated-page text lives in the catalogs, not in the page code', () => {
  const compilerParts = fs.readdirSync(`${REPO}/packages/cli/studio/js`).filter(name => /^compiler(?:-[a-z-]+)?\.ts$/.test(name)).map(name => `packages/cli/studio/js/${name}`);
  for (const file of [...pageScriptFiles(), ...['packages/cli/cli/page.ts', 'packages/cli/cli/html.ts', 'packages/cli/cli/book.ts', 'packages/cli/cli/fragment.ts', ...compilerParts, 'packages/cli/studio/js/i18n.ts'].map(rel => `${REPO}/${rel}`)]) {
    assert.deepEqual(jsStringLiteralsOf(file, fs.readFileSync(file, 'utf-8')).filter(({ text }) => JAPANESE.test(text)), [], file);
  }
  for (const file of pageScriptFiles()) assert.deepEqual(userFacingLiterals(file), [], file);
});

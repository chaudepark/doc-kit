import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'vitest';
import { compileMd, diagnoseMd } from '../../packages/cli/studio/js/compiler.ts';
import { jsStringLiteralsOf, userFacingLiterals } from './i18n-scan.ts';
import { type CallNode, type JsModule, callsTo, readJs, stringValue } from './js-ast.ts';
import { REPO } from './run.ts';
import { readTextCatalog } from './schemas/i18n-catalogs.ts';
import { START_TAG, STUDIO_PAGE, attributesOf, studioPageMarkup, translatedPageElements } from './studio-page-markup.ts';
import { STUDIO_JS_DIR, isStudioModuleSource, studioModuleName } from './studio-dom.ts';

type Catalog = Readonly<Record<string, string>>;

const catalog = (lang: string): Catalog => readTextCatalog(`${REPO}/packages/cli/i18n/${lang}.json`);
const CATALOGS = { en: catalog('en'), ja: catalog('ja') };
const STUDIO_PRESETS = ['guide', 'runbook', 'blank', 'notice', 'howto'];
const PRESET_OF_PLACEHOLDER_TEXT_THE_CHECK_ASKS_THE_WRITER_TO_REPLACE = 'template.studio.blank';

function assertTheTemplatesOf(lang: string, entries: Catalog): void {
  const snippets = Object.keys(entries).filter(key => /^template\.snippet\.[^.]+$/.test(key));
  assert.ok(snippets.length > 10, lang);
  for (const key of snippets) {
    assert.equal(entries[key]?.split('{text}').length, 2, `${lang} ${key} marks the selection once`);
    assert.ok(entries[`${key}.text`], `${lang} ${key}.text`);
  }
  for (const name of STUDIO_PRESETS) assert.ok(entries[`template.studio.${name}`]?.endsWith('\n'), `${lang} template.studio.${name}`);
}

function assertThePresetReadsCleanly(lang: string, name: string, markdown: string): void {
  assert.deepEqual(compileMd(markdown, 'untitled.md').warnings, [], `${lang} ${name} compiles with no warning`);
  if (name !== PRESET_OF_PLACEHOLDER_TEXT_THE_CHECK_ASKS_THE_WRITER_TO_REPLACE) assert.deepEqual(diagnoseMd(markdown).findings, [], `${lang} ${name} passes the readability check`);
}

test('every studio preset in every language compiles with no warning and no readability finding issue 168', () => {
  assert.match(fs.readFileSync(`${STUDIO_JS_DIR}/presets.ts`, 'utf-8'), new RegExp(`new Set\\(\\[${STUDIO_PRESETS.map(name => `'${name}'`).join(', ')}\\]\\)`));
  for (const [lang, entries] of Object.entries(CATALOGS)) {
    const presets = Object.keys(entries).filter(key => key.startsWith('template.studio.'));
    assert.deepEqual(presets, STUDIO_PRESETS.map(name => `template.studio.${name}`).sort(), lang);
    for (const key of presets) assertThePresetReadsCleanly(lang, key, entries[key] ?? '');
  }
});

const EVERYDAY_PRESET_BLOCKS = { notice: [':::tldr', '- [ ] ', ':::warn', ':::glossary'], howto: [':::tldr', ':::steps', ':::simple', ':::deep', ':::glossary'] };

test('the everyday presets hold the blocks a notice and a how-to need and the studio menu offers them issue 168', () => {
  for (const [name, blocks] of Object.entries(EVERYDAY_PRESET_BLOCKS)) {
    for (const [lang, entries] of Object.entries(CATALOGS)) assert.deepEqual(blocks.filter(block => !entries[`template.studio.${name}`]?.includes(block)), [], `${lang} ${name}`);
    assert.ok(studioPageMarkup().includes(`data-cmd="template-${name}" role="menuitem"><span data-i18n="menu.template.${name}">`), `the menu offers ${name}`);
  }
  assert.match(CATALOGS.ja['template.studio.howto'] ?? '', /\{[^|{}]+\|[ぁ-ん]+\}/, 'the japanese how-to shows a ruby');
});

test('every document template studio inserts comes from the catalogs with one place for the selection', () => {
  for (const [lang, entries] of Object.entries(CATALOGS)) assertTheTemplatesOf(lang, entries);
});

type NamedKey = readonly [string, string];
type ArgumentNode = CallNode['arguments'][number] | undefined;

const catalogKeysOfACall = ([call, key]: NamedKey): string[] => (call === 'uiCount' ? [`studio.${key}.one`, `studio.${key}.other`] : [`studio.${key}`]);
const KEY_ARGUMENT_OF = { uiText: 0, uiCount: 0, sideNotice: 0, showUiText: 1 };
const literalKeysOf = (node: ArgumentNode): string[] => (node?.type === 'ConditionalExpression' ? [...literalKeysOf(node.consequent), ...literalKeysOf(node.alternate)] : [stringValue(node)].filter(key => key !== undefined));
const keysNamedByCall = (module: JsModule, call: string, position: number): NamedKey[] => callsTo(module, call).flatMap(found => literalKeysOf(found.arguments[position]).map(key => [call, key] as const));
const keysNamedByCallsIn = (module: JsModule): NamedKey[] => Object.entries(KEY_ARGUMENT_OF).flatMap(([call, position]) => keysNamedByCall(module, call, position));

test('every catalog key the studio code names exists in english', () => {
  const modules = fs.readdirSync(STUDIO_JS_DIR).filter(isStudioModuleSource).map(name => readJs(`${STUDIO_JS_DIR}/${name}`));
  const named = modules.flatMap(keysNamedByCallsIn).flatMap(catalogKeysOfACall);
  assert.ok(named.length > 50, `${named.length} keys named`);
  assert.deepEqual(named.filter(key => !Object.hasOwn(CATALOGS.en, key)), []);
});

const MODULE_SHARED_WITH_THE_CLI_WHOSE_COMPILE_WARNINGS_THE_CLI_TRACK_MOVES_TO_THE_CATALOGS = 'compiler.js';
const PAGE_MARKUP_THE_PREVIEW_CUTS_AT_READ_AS_WORDS_BECAUSE_THE_TAG_IS_LEFT_OPEN = ['<span class="dk-readtime" ', '<aside class="dk-toc"'];

test('studio scripts hold no user-facing text of their own', () => {
  const files = fs.readdirSync(STUDIO_JS_DIR).filter(name => isStudioModuleSource(name) && studioModuleName(name) !== MODULE_SHARED_WITH_THE_CLI_WHOSE_COMPILE_WARNINGS_THE_CLI_TRACK_MOVES_TO_THE_CATALOGS);
  assert.ok(files.length > 10);
  for (const name of files) assert.deepEqual(userFacingLiterals(`${STUDIO_JS_DIR}/${name}`, PAGE_MARKUP_THE_PREVIEW_CUTS_AT_READ_AS_WORDS_BECAUSE_THE_TAG_IS_LEFT_OPEN), [], name);
  assert.ok(jsStringLiteralsOf('app.ts', fs.readFileSync(`${STUDIO_JS_DIR}/app.ts`, 'utf-8')).length > 0);
});

const HTML_TEXT_THAT_IS_MARKUP_KEYS_OR_THE_PRODUCT_NAME = new Set([
  'doc-kit', 'doc-kit Studio', 'Aa', '.html', '⌘K', '⌘P', '⌘O', '⇧⌘O', '⇧⌘S', '⌘N',
  ':::analogy', ':::steps', ':::warn', ':::info', ':::ba', ':::glossary',
]);
const HTML_ATTRIBUTES_PEOPLE_READ = ['title', 'aria-label', 'placeholder', 'alt'];
const LETTER = /\p{L}/u;
const readByPeople = ([name, value]: readonly [string, string]): boolean => HTML_ATTRIBUTES_PEOPLE_READ.includes(name) && LETTER.test(value);
const attributesPeopleRead = ([, tag = '', rest = '']: RegExpMatchArray): string[] => Object.entries(attributesOf(rest)).filter(readByPeople).map(([name, value]) => `<${tag} ${name}="${value}">`);
const decodeEntities = (text: string): string => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#10;/g, '\n').replace(/&amp;/g, '&');

function assertThePageHoldsNoWordsOfItsOwn(markup: string): void {
  const words = markup.split(/<[^>]*>/).map(text => decodeEntities(text).trim()).filter(text => LETTER.test(text));
  assert.deepEqual(words.filter(text => !HTML_TEXT_THAT_IS_MARKUP_KEYS_OR_THE_PRODUCT_NAME.has(text)), []);
  const readAttributes = [...markup.matchAll(START_TAG)].flatMap(attributesPeopleRead);
  assert.deepEqual(readAttributes, []);
  const filledElementsWithText = [...markup.matchAll(/<([a-z][\w-]*)\b[^>]*\sdata-i18n="[^"]*"[^>]*>([\s\S]*?)<\/\1>/g)].filter(([, , inner]) => inner !== '').map(([whole]) => whole);
  assert.deepEqual(filledElementsWithText, [], 'an element filled from the catalog is empty in the page');
}

const JARGON = /HTML|Markdown|Doctor|Workspace|ワークスペース|エクスポート|コマンド|Command/i;
const PRIMARY_CONTROL_KEY = /^(studio\.(export|menu|command|doctor|palette|ribbon|save|group)\.|studio\.sidebar\.title$|desktop\.menu\.)/;

test('studio and desktop primary controls speak plain language with no developer jargon issue 167', () => {
  for (const [lang, entries] of Object.entries(CATALOGS)) {
    const jargon = Object.entries(entries).filter(([key, text]) => PRIMARY_CONTROL_KEY.test(key) && JARGON.test(text));
    assert.deepEqual(jargon, [], `${lang} primary controls`);
  }
});

test('desktop menu items say what the studio commands say issue 167', () => {
  for (const [lang, entries] of Object.entries(CATALOGS)) {
    const menu = Object.entries(entries).filter(([key]) => /^desktop\.menu\.[a-z]+-[a-z-]+$/.test(key) && !key.startsWith('desktop.menu.app-'));
    assert.ok(menu.length > 20, lang);
    for (const [key, text] of menu) assert.equal(text, entries[key.replace('desktop.menu.', 'studio.command.')], `${lang} ${key}`);
  }
});

const FORMAT_BUTTONS = ['h2', 'bold', 'mark', 'code', 'ruby', 'kbd'];

test('every ribbon format button shows a word and a tooltip from the catalogs issue 167', () => {
  const tools = [...studioPageMarkup().matchAll(START_TAG)].map(([, , rest = '']) => attributesOf(rest)).filter(attrs => attrs['class'] === 'st-tool');
  const textOf = (lang: 'en' | 'ja', insert: string, attribute: string): string | undefined => CATALOGS[lang][`studio.${tools.find(attrs => attrs['data-ins'] === insert)?.[attribute]}`];
  assert.deepEqual(FORMAT_BUTTONS.map(insert => textOf('ja', insert, 'data-i18n')), ['見出し', '太字', 'マーカー', 'コード', 'ふりがな', 'キー']);
  assert.deepEqual(FORMAT_BUTTONS.map(insert => textOf('en', insert, 'data-i18n')), ['Heading', 'Bold', 'Highlight', 'Code', 'Ruby', 'Key']);
  for (const insert of FORMAT_BUTTONS) assert.ok(textOf('ja', insert, 'data-i18n-title') && textOf('en', insert, 'data-i18n-title'), `${insert} has a tooltip`);
});

test('the studio page holds no text of its own: every word comes from the catalogs at runtime', () => {
  assertThePageHoldsNoWordsOfItsOwn(studioPageMarkup());
  assert.ok(translatedPageElements().length > 60, `${translatedPageElements().length} elements take their text from the catalog`);
  assert.match(fs.readFileSync(STUDIO_PAGE, 'utf-8'), /<html lang="en">/, 'the page starts in the base language until Studio picks one');
  assert.match(fs.readFileSync(STUDIO_PAGE, 'utf-8'), /<select id="lang-pick"[^>]* data-i18n-label="language\.label"/);
});

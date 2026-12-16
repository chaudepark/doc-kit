import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { diagnoseMd, findingMessage, findingText } from '../../packages/cli/studio/js/compiler.ts';
import { i18nFill } from '../../packages/cli/studio/js/i18n.ts';
import { jsStringLiteralsOf, userFacingLiterals } from './i18n-scan.ts';
import { callsTo, readJs, stringValue } from './js-ast.ts';
import { REPO } from './run.js';
import { STUDIO_JS_DIR, STUDIO_NODE_DOM_STUB_DESKTOP_WHEN_STUB_TAURI_IS_DEFINED_TRUE, isStudioModuleSource, runNodeScript, shippedStudioJsInManifestOrder, studioModuleName } from './studio-dom.js';

const STUDIO_PAGE = `${REPO}/packages/cli/studio/index.html`;
const MODULES_THAT_MEASURE_THE_LAYOUT_A_NODE_STUB_HAS_NOT = ['resizer.js'];
const catalog = lang => JSON.parse(fs.readFileSync(`${REPO}/packages/cli/i18n/${lang}.json`, 'utf-8'));
const CATALOGS = { en: catalog('en'), ja: catalog('ja') };
const studioText = (lang, key, params = {}) => i18nFill(CATALOGS[lang][`studio.${key}`] ?? CATALOGS.en[`studio.${key}`], params);
const escapeHtml = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const DOCTOR_DOCUMENT = '# Title\n\n#### Skipped\n\n![](a.png)\n';

const ATTRIBUTE = /([\w:-]+)(?:\s*=\s*"([^"]*)")?/g;
const START_TAG = /<([a-z][\w-]*)\b([^>]*?)\/?>/g;
const SCRIPT_OR_STYLE_ELEMENT = /<(script|style)\b[^>]*>[\s\S]*?<\/\1>/g;
const studioPageMarkup = () => fs.readFileSync(STUDIO_PAGE, 'utf-8').replace(SCRIPT_OR_STYLE_ELEMENT, '');
const attributesOf = text => Object.fromEntries([...text.matchAll(ATTRIBUTE)].map(([, name, value]) => [name.toLowerCase(), value ?? '']));
const datasetName = name => name.slice('data-'.length).replace(/-([a-z])/g, (_, c) => c.toUpperCase());

function translatedPageElements() {
  return [...studioPageMarkup().matchAll(START_TAG)]
    .map(([, tag, rest]) => ({ tag, attrs: attributesOf(rest) }))
    .filter(({ attrs }) => Object.keys(attrs).some(name => name.startsWith('data-i18n')))
    .map(({ tag, attrs }) => ({
      tag,
      id: attrs.id || '',
      dataset: Object.fromEntries(Object.entries(attrs).filter(([name]) => name.startsWith('data-i18n')).map(([name, value]) => [datasetName(name), value])),
    }));
}

const LANGUAGE_HARNESS = String.raw`
const STUB_LANGUAGES = __LANGUAGES__;
const STUB_STORAGE = __STORAGE__;
const STUB_TAURI = __TAURI__;
__DOM_STUB__
const invoked = [];
if (STUB_TAURI) window.__TAURI_INTERNALS__.invoke = async (cmd, args) => { invoked.push([cmd, args]); return null; };
const removed = [];
const removeItem = localStorage.removeItem;
localStorage.removeItem = k => { removed.push(k); removeItem(k); };
const pageElements = __PAGE_ELEMENTS__.map(({ tag, id, dataset }) => {
  const el = id ? getEl(id) : makeEl(tag);
  Object.assign(el.dataset, dataset);
  return el;
});
const carriesCatalogText = el => Object.keys(el.dataset).some(name => name.startsWith('i18n'));
document.querySelectorAll = selector => (selector.includes('data-i18n') ? [...new Set([...pageElements, ...els.values()])].filter(carriesCatalogText) : []);
__MODULES__
const pick = document.getElementById('lang-pick');
const lastMark = () => [...editorWarningsByLine.values()].flat();
const snapshot = () => ({
  lang: document.documentElement.lang,
  page: pageElements.map(el => ({ key: el.dataset.i18n, params: el.dataset.i18nParams, text: el.textContent, title: el.getAttribute('title'), label: el.getAttribute('aria-label'), placeholder: el.getAttribute('placeholder') })),
  toast: toastEl.textContent,
  doctorButton: docButton.textContent,
  doctorTitle: docTitle.textContent,
  doctorPanel: docBody.innerHTML,
  marks: lastMark(),
  history: document.getElementById('stat-hist').textContent,
  sync: syncButton.textContent,
  env: envBadge.textContent,
  palette: buildCmdItems().map(c => c.label),
  picker: pick.innerHTML,
  pickerValue: pick.value,
  stored: localStorage.getItem('dk-studio-lang'),
  invoked: invoked.filter(([cmd]) => cmd === 'set_language'),
  removed: [...removed],
});
const choose = value => { pick.value = value; pick.dispatch('change', { target: pick }); };
(async () => {
  while (!document.documentElement.dataset.studioReady) await new Promise(r => setTimeout(r, 1));
  const seeAfterANewDocument = async () => {
    toastEl.textContent = '';
    await runCommand('file-new');
    setDocument({ name: 'doctor.md', text: __DOCTOR_DOCUMENT__ });
    return snapshot();
  };
  const steps = { boot: await seeAfterANewDocument(), picked: [] };
  for (const value of __CHOICES__) {
    choose(value);
    const rightAway = snapshot();
    steps.picked.push({ ...(await seeAfterANewDocument()), rightAway });
  }
  process.stdout.write(JSON.stringify(steps));
})().catch(e => { console.error(e); process.exit(1); });
`;

function runStudio({ languages, storage = {}, tauri = false, choices = [], catalogs = null }) {
  const modules = shippedStudioJsInManifestOrder(MODULES_THAT_MEASURE_THE_LAYOUT_A_NODE_STUB_HAS_NOT);
  const withCatalogs = catalogs ? modules.replace(/^const I18N_CATALOGS = .*;\n/, () => `const I18N_CATALOGS = ${JSON.stringify(catalogs)};\n`) : modules;
  const script = Object.entries({
    __DOM_STUB__: STUDIO_NODE_DOM_STUB_DESKTOP_WHEN_STUB_TAURI_IS_DEFINED_TRUE,
    __MODULES__: withCatalogs,
    __LANGUAGES__: JSON.stringify(languages),
    __STORAGE__: JSON.stringify(storage),
    __TAURI__: JSON.stringify(tauri),
    __CHOICES__: JSON.stringify(choices),
    __PAGE_ELEMENTS__: JSON.stringify(translatedPageElements()),
    __DOCTOR_DOCUMENT__: JSON.stringify(DOCTOR_DOCUMENT),
  }).reduce((text, [placeholder, value]) => text.replaceAll(placeholder, () => value), LANGUAGE_HARNESS);
  const result = runNodeScript(script, 'test_studio_language.cjs');
  assert.equal(result.code, 0, result.stderr.slice(-3000));
  return JSON.parse(result.stdout);
}

const pickerOptions = html => [...html.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/g)].map(([, value, name]) => [value, name]);
const I18N_TARGETS = [['i18n', 'text'], ['i18nTitle', 'title'], ['i18nLabel', 'label'], ['i18nPlaceholder', 'placeholder']];

function assertStudioSpeaksRightAway(lang, seen, label) {
  assertStudioSpeaks(lang, { ...seen.rightAway, toast: studioText(lang, 'toast.undoable', { action: studioText(lang, 'toast.newDocument') }) }, `${label} before anything else happens`);
  assertStudioSpeaks(lang, seen, label);
}

function assertStudioSpeaks(lang, seen, label) {
  const say = (key, params) => studioText(lang, key, params);
  const findings = diagnoseMd(DOCTOR_DOCUMENT).findings;
  assert.equal(seen.lang, lang, `${label}: <html lang>`);
  translatedPageElements().forEach(({ dataset }, i) => {
    const keys = { ...dataset, i18n: seen.page[i].key };
    for (const [name, field] of I18N_TARGETS) {
      if (keys[name]) assert.equal(seen.page[i][field], say(keys[name], JSON.parse(seen.page[i].params || '{}')), `${label}: data-${name} ${keys[name]}`);
    }
  });
  assert.equal(seen.toast, say('toast.undoable', { action: say('toast.newDocument') }), `${label}: toast`);
  assert.equal(seen.doctorButton, say('doctor.button.other', { count: findings.length }), `${label}: Doctor button`);
  assert.equal(seen.doctorTitle, say('doctor.title.other', { count: findings.length }), `${label}: Doctor title`);
  assert.ok(seen.doctorPanel.includes(`>${say('doctor.line', { line: 3 })}</button>`), `${label}: ${seen.doctorPanel}`);
  assert.ok(seen.doctorPanel.includes(escapeHtml(findingMessage(lang, findings[0]))), `${label}: ${seen.doctorPanel}`);
  assert.deepEqual(seen.marks, findings.map(f => say('doctor.mark', findingText(lang, f))), `${label}: editor marks`);
  assert.equal(seen.history, say('status.history', { step: 1, steps: 1 }), `${label}: history`);
  assert.equal(seen.sync, say('sync.on'), `${label}: sync scroll button`);
  assert.ok(seen.palette.includes(say('command.file-save')), `${label}: palette ${seen.palette}`);
  assert.ok(seen.palette.includes(say('palette.insertBlock', { name: say('block.tldr') })), `${label}: palette blocks`);
}

test('studio speaks the language of navigator.languages, japanese or english', () => {
  assertStudioSpeaks('ja', runStudio({ languages: ['ja-JP', 'en'] }).boot, 'ja-JP');
  assertStudioSpeaks('en', runStudio({ languages: ['en-US', 'ja'] }).boot, 'en-US');
  assertStudioSpeaks('ja', runStudio({ languages: ['fr-FR', 'ja'] }).boot, 'the first language with a catalog');
  assert.notEqual(CATALOGS.en['studio.toast.newDocument'], CATALOGS.ja['studio.toast.newDocument'], 'the two languages read differently');
});

test('studio falls back to english for a language without a catalog', () => {
  assertStudioSpeaks('en', runStudio({ languages: ['fr-FR', 'de'] }).boot, 'fr-FR');
  assertStudioSpeaks('en', runStudio({ languages: [] }).boot, 'no browser language');
});

test('the saved language override wins over navigator.languages and an unknown saved value is ignored', () => {
  assertStudioSpeaks('en', runStudio({ languages: ['ja-JP'], storage: { 'dk-studio-lang': 'en' } }).boot, 'saved en');
  assertStudioSpeaks('ja', runStudio({ languages: ['en-US'], storage: { 'dk-studio-lang': 'ja' } }).boot, 'saved ja');
  assertStudioSpeaks('ja', runStudio({ languages: ['ja-JP'], storage: { 'dk-studio-lang': 'xx' } }).boot, 'saved xx');
});

test('the language picker lists every catalog by its own name, saves the choice and re-renders without a reload', () => {
  const { boot, picked } = runStudio({ languages: ['ja-JP'], choices: ['en', 'ja', ''] });
  assert.equal(boot.pickerValue, '');
  assert.deepEqual(pickerOptions(boot.picker), [['', studioText('ja', 'language.auto', { name: '日本語' })], ['en', 'English'], ['ja', '日本語']]);
  assertStudioSpeaksRightAway('en', picked[0], 'picked en');
  assert.equal(picked[0].stored, 'en');
  assert.equal(picked[0].pickerValue, 'en');
  assert.deepEqual(pickerOptions(picked[0].picker)[0], ['', studioText('en', 'language.auto', { name: '日本語' })], 'automatic names the browser language');
  assertStudioSpeaksRightAway('ja', picked[1], 'picked ja');
  assert.equal(picked[1].stored, 'ja');
  assertStudioSpeaksRightAway('ja', picked[2], 'picked automatic');
  assert.equal(picked[2].stored, null);
  assert.deepEqual(picked[2].removed, ['dk-studio-lang'], 'automatic forgets the saved choice');
  assert.deepEqual(picked[2].invoked, [], 'the browser host asks no desktop command');
});

test('the desktop host hears the studio language at boot and whenever it changes', () => {
  const { boot, picked } = runStudio({ languages: ['en-US'], tauri: true, choices: ['ja', ''] });
  assertStudioSpeaks('en', boot, 'desktop');
  assert.equal(boot.env, studioText('en', 'env.desktop'));
  assert.deepEqual(boot.invoked, [['set_language', { lang: 'en' }]]);
  assert.deepEqual(picked[0].invoked.at(-1), ['set_language', { lang: 'ja' }]);
  assert.equal(picked[0].env, studioText('ja', 'env.desktop'));
  assert.deepEqual(picked[1].invoked.at(-1), ['set_language', { lang: 'en' }]);
});

test('a new studio language is a new catalog and nothing else', () => {
  const german = { ...CATALOGS.en, 'language.name': 'Deutsch', 'studio.toast.newDocument': 'Neues Dokument erstellt', 'studio.save.button': 'Speichern' };
  const { boot } = runStudio({ languages: ['de-DE'], catalogs: { de: german, ...CATALOGS } });
  assert.equal(boot.lang, 'de');
  assert.equal(boot.toast, i18nFill(german['studio.toast.undoable'], { action: 'Neues Dokument erstellt' }));
  const saveButton = translatedPageElements().findIndex(({ dataset }) => dataset.i18n === 'save.button');
  assert.equal(boot.page[saveButton].text, 'Speichern');
  assert.deepEqual(pickerOptions(boot.picker).map(([value]) => value), ['', 'de', 'en', 'ja']);
  assert.ok(pickerOptions(boot.picker).some(([value, name]) => value === 'de' && name === 'Deutsch'), boot.picker);
});

test('every document template studio inserts comes from the catalogs with one place for the selection', () => {
  for (const [lang, entries] of Object.entries(CATALOGS)) {
    const snippets = Object.keys(entries).filter(key => /^template\.snippet\.[^.]+$/.test(key));
    assert.ok(snippets.length > 10, lang);
    for (const key of snippets) {
      assert.equal(entries[key].split('{text}').length, 2, `${lang} ${key} marks the selection once`);
      assert.ok(entries[`${key}.text`], `${lang} ${key}.text`);
    }
    for (const name of ['guide', 'runbook', 'blank']) assert.ok(entries[`template.studio.${name}`].endsWith('\n'), `${lang} template.studio.${name}`);
  }
});

const catalogKeysOfACall = ([call, key]) => (call === 'uiCount' ? [`studio.${key}.one`, `studio.${key}.other`] : [`studio.${key}`]);
const KEY_ARGUMENT_OF = { uiText: 0, uiCount: 0, sideNotice: 0, showUiText: 1 };
const literalKeysOf = node => (node?.type === 'ConditionalExpression' ? [...literalKeysOf(node.consequent), ...literalKeysOf(node.alternate)] : [stringValue(node)].filter(key => key !== undefined));
const keysNamedByCall = (module, call, at) => callsTo(module, call).flatMap(found => literalKeysOf(found.arguments[at]).map(key => [call, key]));
const keysNamedByCallsIn = module => Object.entries(KEY_ARGUMENT_OF).flatMap(([call, at]) => keysNamedByCall(module, call, at));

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
  assert.ok(jsStringLiteralsOf('app.js', fs.readFileSync(`${STUDIO_JS_DIR}/app.js`, 'utf-8')).length > 0);
});

const HTML_TEXT_THAT_IS_MARKUP_KEYS_OR_THE_PRODUCT_NAME = new Set([
  'doc-kit', 'doc-kit Studio', 'H2', 'B', 'Aa', '.html', '⌘K', '⌘P', '⌘O', '⇧⌘O', '⇧⌘S', '⌘N',
  ':::analogy', ':::steps', ':::warn', ':::info', ':::ba', ':::glossary',
]);
const HTML_ATTRIBUTES_PEOPLE_READ = ['title', 'aria-label', 'placeholder', 'alt'];
const readByPeople = ([name, value]) => HTML_ATTRIBUTES_PEOPLE_READ.includes(name) && LETTER.test(value);
const attributesPeopleRead = ([, tag, rest]) => Object.entries(attributesOf(rest)).filter(readByPeople).map(([name, value]) => `<${tag} ${name}="${value}">`);
const LETTER = /\p{L}/u;
const decodeEntities = text => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#10;/g, '\n').replace(/&amp;/g, '&');

test('the studio page holds no text of its own: every word comes from the catalogs at runtime', () => {
  const markup = studioPageMarkup();
  const words = markup.split(/<[^>]*>/).map(text => decodeEntities(text).trim()).filter(text => LETTER.test(text));
  assert.deepEqual(words.filter(text => !HTML_TEXT_THAT_IS_MARKUP_KEYS_OR_THE_PRODUCT_NAME.has(text)), []);
  const readAttributes = [...markup.matchAll(START_TAG)].flatMap(attributesPeopleRead);
  assert.deepEqual(readAttributes, []);
  const filledElementsWithText = [...markup.matchAll(/<([a-z][\w-]*)\b[^>]*\sdata-i18n="[^"]*"[^>]*>([\s\S]*?)<\/\1>/g)].filter(([, , inner]) => inner !== '').map(([whole]) => whole);
  assert.deepEqual(filledElementsWithText, [], 'an element filled from the catalog is empty in the page');
  assert.ok(translatedPageElements().length > 60, `${translatedPageElements().length} elements take their text from the catalog`);
  assert.match(fs.readFileSync(STUDIO_PAGE, 'utf-8'), /<html lang="en">/, 'the page starts in the base language until Studio picks one');
  assert.match(fs.readFileSync(STUDIO_PAGE, 'utf-8'), /<select id="lang-pick"[^>]* data-i18n-label="language\.label"/);
});

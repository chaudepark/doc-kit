import assert from 'node:assert/strict';
import { type Element, HTMLElement, HTMLSelectElement, SVGElement } from 'happy-dom';
import { type Mock, test, vitest } from 'vitest';
import { diagnoseMd, findingMessage, findingText } from '../../packages/cli/studio/js/compiler.ts';
import { i18nFill } from '../../packages/cli/studio/js/i18n.ts';
import { REPO } from './run.ts';
import { i18nParamsOf, readTextCatalog } from './schemas/i18n-catalogs.ts';
import { fieldOfEach, listOf } from './schemas/studio-values.ts';
import { type Studio, withStudio } from './studio-dom.ts';
import { translatedPageElements } from './studio-page-markup.ts';

type Catalog = Readonly<Record<string, string>>;
type Say = (key: string, params?: Readonly<Record<string, unknown>>) => string;
type ShownField = 'text' | 'title' | 'label' | 'placeholder';
type Invoke = Mock<(command: string, args?: unknown) => Promise<null>>;
type RemoveItem = { readonly mock: { readonly calls: readonly (readonly [string])[] } };

interface SeenElement {
  readonly dataset: Readonly<Record<string, string>>;
  readonly text: string | null;
  readonly title: string | null;
  readonly label: string | null;
  readonly placeholder: string | null;
}

interface Seen {
  readonly lang: string;
  readonly page: readonly SeenElement[];
  readonly toast: string | null;
  readonly doctorButton: string | null;
  readonly doctorTitle: string | null;
  readonly doctorPanel: string;
  readonly doctorPanelText: string | null;
  readonly marks: readonly unknown[];
  readonly history: string | null;
  readonly sync: string | null;
  readonly env: string | null;
  readonly palette: readonly unknown[];
  readonly picker: readonly (readonly [string, string | null])[];
  readonly pickerValue: string;
  readonly stored: string | null;
  readonly invoked: readonly (readonly unknown[])[];
  readonly removed: readonly string[];
}

interface Steps {
  readonly boot: Seen;
  readonly picked: (Seen & { readonly rightAway: Seen })[];
}

interface StudioRun {
  readonly languages: readonly string[];
  readonly storage?: Readonly<Record<string, string>>;
  readonly tauri?: boolean;
  readonly choices?: readonly string[];
  readonly catalogs?: Readonly<Record<string, Catalog>> | null;
}

const catalog = (lang: string): Catalog => readTextCatalog(`${REPO}/packages/cli/i18n/${lang}.json`);
const CATALOGS = { en: catalog('en'), ja: catalog('ja') };
function studioText(lang: 'en' | 'ja', key: string, params: Readonly<Record<string, unknown>> = {}): string {
  const template = CATALOGS[lang][`studio.${key}`] ?? CATALOGS.en[`studio.${key}`];
  if (template === undefined) throw new RangeError(`no catalog has studio.${key}`);
  return i18nFill(template, params);
}
const DOCTOR_DOCUMENT = '# Title\n\n#### Skipped\n\n![](a.png)\n';

const I18N_TARGETS: readonly (readonly [string, ShownField])[] = [['i18n', 'text'], ['i18nTitle', 'title'], ['i18nLabel', 'label'], ['i18nPlaceholder', 'placeholder']];
const datasetOf = (element: Element): Readonly<Record<string, string | undefined>> => (element instanceof HTMLElement || element instanceof SVGElement ? element.dataset : {});
const catalogDataset = (element: Element): Record<string, string> =>
  Object.fromEntries(Object.entries(datasetOf(element)).flatMap(([name, value]) => (name.startsWith('i18n') && value !== undefined ? [[name, value]] : [])));
const takesCatalogText = (element: Element): boolean => Object.keys(catalogDataset(element)).length > 0;

function seenElement(element: Element): SeenElement {
  return { dataset: catalogDataset(element), text: element.textContent, title: element.getAttribute('title'), label: element.getAttribute('aria-label'), placeholder: element.getAttribute('placeholder') };
}

function languagePicker({ byId }: Studio): HTMLSelectElement {
  const picker = byId('lang-pick');
  assert.ok(picker instanceof HTMLSelectElement, '#lang-pick is a select');
  return picker;
}

function studioSnapshot(studio: Studio, invoke: Invoke, removeItem: RemoveItem): Seen {
  const { view, document, byId, binding, call } = studio;
  const picker = languagePicker(studio);
  return structuredClone({
    lang: document.documentElement.lang,
    page: [...document.querySelectorAll('*')].filter(takesCatalogText).map(seenElement),
    toast: byId('toast').textContent,
    doctorButton: byId('btn-doctor').textContent,
    doctorTitle: byId('doc-pop-title').textContent,
    doctorPanel: byId('doc-pop-body').innerHTML,
    doctorPanelText: byId('doc-pop-body').textContent,
    marks: listOf(binding('[...editorWarningsByLine.values()].flat()'), 'the editor marks'),
    history: byId('stat-hist').textContent,
    sync: byId('btn-sync').textContent,
    env: byId('env-badge').textContent,
    palette: fieldOfEach(call('buildCmdItems'), 'label'),
    picker: [...picker.options].map(option => [option.value, option.textContent] as const),
    pickerValue: picker.value,
    stored: view.localStorage.getItem('dk-studio-lang'),
    invoked: invoke.mock.calls.filter(([command]) => command === 'set_language'),
    removed: removeItem.mock.calls.map(([key]) => key),
  });
}

async function seeAfterANewDocument(studio: Studio, snapshot: () => Seen): Promise<Seen> {
  studio.byId('toast').textContent = '';
  await studio.call('runCommand', 'file-new');
  studio.call('setDocument', { name: 'doctor.md', text: DOCTOR_DOCUMENT });
  return snapshot();
}

async function pickEachLanguage(studio: Studio, choices: readonly string[], snapshot: () => Seen): Promise<Steps['picked']> {
  const picked: Steps['picked'] = [];
  for (const value of choices) {
    const picker = languagePicker(studio);
    picker.value = value;
    picker.dispatchEvent(new studio.view.Event('change', { bubbles: true }));
    const rightAway = snapshot();
    picked.push({ ...(await seeAfterANewDocument(studio, snapshot)), rightAway });
  }
  return picked;
}

async function runStudio({ languages, storage = {}, tauri = false, choices = [], catalogs = null }: StudioRun): Promise<Steps> {
  const invoke: Invoke = vitest.fn(async () => null);
  return withStudio({ languages, storage, desktop: tauri ? invoke : null, catalogs }, async studio => {
    const removeItem = vitest.spyOn(studio.view.localStorage, 'removeItem');
    const snapshot = (): Seen => studioSnapshot(studio, invoke, removeItem);
    const boot = await seeAfterANewDocument(studio, snapshot);
    return { boot, picked: await pickEachLanguage(studio, choices, snapshot) };
  });
}

function assertStudioSpeaksRightAway(lang: 'en' | 'ja', seen: Seen & { readonly rightAway: Seen } | undefined, label: string): void {
  assert.ok(seen, `${label}: Studio was seen`);
  assertStudioSpeaks(lang, { ...seen.rightAway, toast: studioText(lang, 'toast.undoable', { action: studioText(lang, 'toast.newDocument') }) }, `${label} before anything else happens`);
  assertStudioSpeaks(lang, seen, label);
}

function assertTheElementSpeaks(say: Say, { dataset, ...shown }: SeenElement, label: string): void {
  for (const [name, field] of I18N_TARGETS.filter(([target]) => dataset[target])) {
    assert.equal(shown[field], say(dataset[name] ?? '', i18nParamsOf(dataset['i18nParams'] || '{}')), `${label}: data-${name} ${dataset[name]}`);
  }
}

function assertTheDoctorSpeaks(lang: 'en' | 'ja', seen: Seen, label: string): void {
  const say: Say = (key, params) => studioText(lang, key, params);
  const findings = diagnoseMd(DOCTOR_DOCUMENT).findings;
  const [first] = findings;
  assert.ok(first, 'the Doctor document has findings');
  assert.equal(seen.doctorButton, say('doctor.button.other', { count: findings.length }), `${label}: Doctor button`);
  assert.equal(seen.doctorTitle, say('doctor.title.other', { count: findings.length }), `${label}: Doctor title`);
  assert.ok(seen.doctorPanel.includes(`>${say('doctor.line', { line: 3 })}</button>`), `${label}: ${seen.doctorPanel}`);
  assert.ok(seen.doctorPanelText?.includes(findingMessage(lang, first)), `${label}: ${seen.doctorPanelText}`);
  assert.deepEqual(seen.marks, findings.map(finding => say('doctor.mark', findingText(lang, finding))), `${label}: editor marks`);
}

function assertStudioSpeaks(lang: 'en' | 'ja', seen: Seen, label: string): void {
  const say: Say = (key, params) => studioText(lang, key, params);
  assert.equal(seen.lang, lang, `${label}: <html lang>`);
  assert.ok(seen.page.length >= translatedPageElements().length, `${label}: ${seen.page.length} elements take their text from the catalog`);
  for (const element of seen.page) assertTheElementSpeaks(say, element, label);
  assert.equal(seen.toast, say('toast.undoable', { action: say('toast.newDocument') }), `${label}: toast`);
  assertTheDoctorSpeaks(lang, seen, label);
  assert.equal(seen.history, say('status.history', { step: 1, steps: 1 }), `${label}: history`);
  assert.equal(seen.sync, say('sync.on'), `${label}: sync scroll button`);
  assert.ok(seen.palette.includes(say('command.file-save')), `${label}: palette ${seen.palette.join(',')}`);
  assert.ok(seen.palette.includes(say('palette.insertBlock', { name: say('block.tldr') })), `${label}: palette blocks`);
}

test('studio speaks the language of navigator.languages, japanese or english', async () => {
  assertStudioSpeaks('ja', (await runStudio({ languages: ['ja-JP', 'en'] })).boot, 'ja-JP');
  assertStudioSpeaks('en', (await runStudio({ languages: ['en-US', 'ja'] })).boot, 'en-US');
  assertStudioSpeaks('ja', (await runStudio({ languages: ['fr-FR', 'ja'] })).boot, 'the first language with a catalog');
  assert.notEqual(CATALOGS.en['studio.toast.newDocument'], CATALOGS.ja['studio.toast.newDocument'], 'the two languages read differently');
});

test('studio falls back to english for a language without a catalog', async () => {
  assertStudioSpeaks('en', (await runStudio({ languages: ['fr-FR', 'de'] })).boot, 'fr-FR');
  assertStudioSpeaks('en', (await runStudio({ languages: [] })).boot, 'no browser language');
});

test('the saved language override wins over navigator.languages and an unknown saved value is ignored', async () => {
  assertStudioSpeaks('en', (await runStudio({ languages: ['ja-JP'], storage: { 'dk-studio-lang': 'en' } })).boot, 'saved en');
  assertStudioSpeaks('ja', (await runStudio({ languages: ['en-US'], storage: { 'dk-studio-lang': 'ja' } })).boot, 'saved ja');
  assertStudioSpeaks('ja', (await runStudio({ languages: ['ja-JP'], storage: { 'dk-studio-lang': 'xx' } })).boot, 'saved xx');
});

function assertPickingEnglish(picked: Seen & { readonly rightAway: Seen } | undefined): void {
  assertStudioSpeaksRightAway('en', picked, 'picked en');
  assert.equal(picked?.stored, 'en');
  assert.equal(picked?.pickerValue, 'en');
  assert.deepEqual(picked?.picker[0], ['', studioText('en', 'language.auto', { name: '日本語' })], 'automatic names the browser language');
}

function assertPickingAutomatic(picked: Seen & { readonly rightAway: Seen } | undefined): void {
  assertStudioSpeaksRightAway('ja', picked, 'picked automatic');
  assert.equal(picked?.stored, null);
  assert.deepEqual(picked?.removed, ['dk-studio-lang'], 'automatic forgets the saved choice');
  assert.deepEqual(picked?.invoked, [], 'the browser host asks no desktop command');
}

test('the language picker lists every catalog by its own name, saves the choice and re-renders without a reload', async () => {
  const { boot, picked: [pickedEnglish, pickedJapanese, pickedAutomatic] } = await runStudio({ languages: ['ja-JP'], choices: ['en', 'ja', ''] });
  assert.equal(boot.pickerValue, '');
  assert.deepEqual(boot.picker, [['', studioText('ja', 'language.auto', { name: '日本語' })], ['en', 'English'], ['ja', '日本語']]);
  assertPickingEnglish(pickedEnglish);
  assertStudioSpeaksRightAway('ja', pickedJapanese, 'picked ja');
  assert.equal(pickedJapanese?.stored, 'ja');
  assertPickingAutomatic(pickedAutomatic);
});

test('the desktop host hears the studio language at boot and whenever it changes', async () => {
  const { boot, picked: [pickedJapanese, pickedAutomatic] } = await runStudio({ languages: ['en-US'], tauri: true, choices: ['ja', ''] });
  assertStudioSpeaks('en', boot, 'desktop');
  assert.equal(boot.env, studioText('en', 'env.desktop'));
  assert.deepEqual(boot.invoked, [['set_language', { lang: 'en' }]]);
  assert.deepEqual(pickedJapanese?.invoked.at(-1), ['set_language', { lang: 'ja' }]);
  assert.equal(pickedJapanese?.env, studioText('ja', 'env.desktop'));
  assert.deepEqual(pickedAutomatic?.invoked.at(-1), ['set_language', { lang: 'en' }]);
});

test('a new studio language is a new catalog and nothing else', async () => {
  const german: Catalog = { ...CATALOGS.en, 'language.name': 'Deutsch', 'studio.toast.newDocument': 'Neues Dokument erstellt', 'studio.save.button': 'Speichern' };
  const { boot } = await runStudio({ languages: ['de-DE'], catalogs: { de: german, ...CATALOGS } });
  assert.equal(boot.lang, 'de');
  assert.equal(boot.toast, i18nFill(german['studio.toast.undoable'] ?? 'the toast of the base catalog', { action: 'Neues Dokument erstellt' }));
  assert.equal(boot.page.find(({ dataset }) => dataset['i18n'] === 'save.button')?.text, 'Speichern');
  assert.deepEqual(boot.picker.map(([value]) => value), ['', 'de', 'en', 'ja']);
  assert.ok(boot.picker.some(([value, name]) => value === 'de' && name === 'Deutsch'), JSON.stringify(boot.picker));
});

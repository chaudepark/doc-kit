import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { callMethod, listOf, liveRecord, textOf } from './schemas/studio-values.ts';
import { type DesktopInvoke, type Studio, withStudio } from './studio-dom.ts';
import { editorOf, inputById } from './studio-fields.ts';

type HostCheck = (studio: Studio) => void;

const KEY_MATCHES: readonly (readonly [keys: string, event: Readonly<Record<string, unknown>>, matches: boolean, message?: string])[] = [
  ['mod+shift+s', { key: 'S', metaKey: true, shiftKey: true }, true],
  ['mod+s', { key: 's', metaKey: true, shiftKey: true }, false, 'Shift must not be ignored for letters'],
  ['mod+s', { key: 's', metaKey: true, altKey: true }, false, 'Alt must not be ignored'],
  ['mod+alt+f', { key: 'ƒ', code: 'KeyF', metaKey: true, altKey: true }, true, 'macOS Option changes e.key'],
  ['mod+s', { key: 'o', code: 'KeyS', ctrlKey: true }, false, 'a layout letter wins over the physical key'],
  ['mod++', { key: '+', ctrlKey: true, shiftKey: true }, true],
  ['mod+=', { key: '=', ctrlKey: true }, true],
];

const commandById = (studio: Studio, id: string): unknown => callMethod(studio.binding('COMMAND_BY_ID'), 'get', [id]);
const commandAvailable = (studio: Studio, id: string): unknown => studio.call('commandAvailable', commandById(studio, id));
const viewMode = (studio: Studio): string | undefined => studio.byId('st-split').dataset['mode'];

function assertKeysMatchTheCommandTable(studio: Studio): void {
  const ids = listOf(studio.binding('COMMANDS'), 'COMMANDS').map(command => liveRecord(command, 'a command')['id']);
  assert.strictEqual(new Set(ids).size, ids.length, 'command ids must be unique');
  for (const [keys, event, matches, message] of KEY_MATCHES) assert.strictEqual(Boolean(studio.call('keyMatches', keys, event)), matches, message);
  const isMac = Boolean(studio.binding('IS_MAC'));
  assert.strictEqual(studio.call('formatKeys', 'mod+shift+s'), isMac ? '⇧⌘S' : 'Ctrl+Shift+S');
  assert.strictEqual(studio.call('formatKeys', 'mod++'), isMac ? '⌘+' : 'Ctrl++');
}

function assertThePaletteHidesProjectSearch(studio: Studio): void {
  const commands = listOf(studio.call('paletteCommands'), 'the palette commands').map(command => liveRecord(command, 'a palette command'));
  const labels = commands.map(command => textOf(command['label'], 'a palette label'));
  assert.ok(!labels.some(label => label.includes('横断検索')), 'palette must hide project search outside the desktop app');
  assert.ok(labels.includes('配れるページを保存'));
  assert.strictEqual(commands.find(command => command['label'] === '配れるページを保存')?.['kbd'], studio.call('formatKeys', 'mod+shift+e'));
}

const PALETTE_SEARCHES: readonly (readonly [query: string, label: string])[] = [
  ['html', '配れるページを保存'],
  ['配れる', '配れるページを保存'],
  ['PDF', '印刷 / PDF で保存'],
  ['印刷', '印刷 / PDF で保存'],
  ['markdown', '下書きを保存'],
  ['下書き', '下書きを保存'],
  ['doctor', '読みやすさチェックを開閉'],
  ['読みやすさ', '読みやすさチェックを開閉'],
];

function paletteLabelsFor(studio: Studio, query: string): (string | null | undefined)[] {
  inputById(studio, 'cmd-in').value = query;
  studio.call('renderCmdList');
  return [...studio.byId('cmd-list').querySelectorAll('.st-cmd-item')].map(item => item.firstElementChild?.textContent);
}

function assertThePaletteFindsPlainAndTechnicalWords(studio: Studio): void {
  for (const [query, label] of PALETTE_SEARCHES) assert.ok(paletteLabelsFor(studio, query).includes(label), `"${query}" finds ${label}`);
}

function assertTheOpenPaletteLeavesUndoAlone(studio: Studio): void {
  studio.call('openCmd');
  assert.strictEqual(studio.key('z', { ctrlKey: true }), false);
  studio.call('closeCmd');
}

function assertTheBrowserRunsEveryShortcut(studio: Studio): void {
  const { byId, key } = studio;
  assert.strictEqual(key('2', { ctrlKey: true }), true);
  assert.strictEqual(viewMode(studio), 'edit');
  assert.strictEqual(key('m', { ctrlKey: true, shiftKey: true }), true, 'Doctor shortcut works in the browser too');
  assert.strictEqual(byId('doc-pop').classList.contains('open'), true);
  assert.strictEqual(byId('btn-doctor').getAttribute('aria-expanded'), 'true');
  for (const desktopOnly of ['file-open-folder', 'edit-find-project']) assert.strictEqual(commandAvailable(studio, desktopOnly), false);
  assertThePaletteHidesProjectSearch(studio);
  assertThePaletteFindsPlainAndTechnicalWords(studio);
  assertTheOpenPaletteLeavesUndoAlone(studio);
}

function assertTheNativeAcceleratorsAreLeftAlone({ key }: Studio): void {
  assert.strictEqual(key('2', { ctrlKey: true }), false);
  assert.strictEqual(key('z', { ctrlKey: true, shiftKey: true }), false, 'Shift+Ctrl+Z is the native Redo accelerator');
  assert.strictEqual(key('y', { ctrlKey: true }), true, 'Ctrl+Y has no native accelerator, so JS runs Redo');
  assert.strictEqual(key('=', { ctrlKey: true }), false, 'Ctrl+= is the native Zoom In accelerator');
  assert.strictEqual(key('+', { ctrlKey: true, shiftKey: true }), true, 'Ctrl++ has no native accelerator, so JS zooms in');
}

function assertTheNativeMenuOwnsItsShortcuts(studio: Studio): void {
  const modeAtLaunch = viewMode(studio);
  assert.equal(modeAtLaunch, 'split');
  assertTheNativeAcceleratorsAreLeftAlone(studio);
  assert.strictEqual(viewMode(studio), modeAtLaunch, 'the native menu, not JS, switches the view on mod+2');
  const native = studio.binding('window.__dkNative');
  callMethod(native, 'action', ['view-mode-preview']);
  assert.strictEqual(viewMode(studio), 'preview');
  callMethod(native, 'action', ['no-such-command']);
  assert.strictEqual(commandAvailable(studio, 'edit-find-project'), true);
}

function assertBoldAppliesInTheEditorOnly(studio: Studio): void {
  const editor = editorOf(studio);
  editor.value = 'word';
  editor.focus();
  editor.setSelectionRange(0, 4);
  assert.strictEqual(studio.key('b', { ctrlKey: true }), true);
  assert.strictEqual(editor.value, '**word**');
  editor.blur();
  assert.strictEqual(studio.key('b', { ctrlKey: true }), false, 'bold shortcut only applies in the editor');
}

const shortcutsFollowTheCommandTable = (assertTheHostRunsItsShortcuts: HostCheck) => (studio: Studio): void => {
  assertKeysMatchTheCommandTable(studio);
  assertTheHostRunsItsShortcuts(studio);
  assertBoldAppliesInTheEditorOnly(studio);
};
const SHORTCUT_HOSTS: readonly (readonly [boolean, DesktopInvoke | null, HostCheck])[] = [[false, null, assertTheBrowserRunsEveryShortcut], [true, async () => null, assertTheNativeMenuOwnsItsShortcuts]];

describe('studio command table drives shortcuts native menu and palette', () => {
  for (const [tauri, desktop, assertTheHostRunsItsShortcuts] of SHORTCUT_HOSTS) {
    test(`desktop=${tauri}`, async () => withStudio({ languages: ['ja-JP'], desktop }, shortcutsFollowTheCommandTable(assertTheHostRunsItsShortcuts)));
  }
});

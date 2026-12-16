import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'vitest';
import { REPO } from './run.ts';
import { readTextCatalog } from './schemas/i18n-catalogs.ts';
import { type StudioCommand, TOGGLE, TOGGLE_LABEL, studioCommandTable } from './studio-commands.ts';

interface MenuItem {
  readonly id: string;
  readonly label: unknown;
  readonly key: string;
}

const NATIVE_MODIFIERS = new Map([['CmdOrCtrl', 'mod'], ['Shift', 'shift'], ['Alt', 'alt']]);

function shortcutOfAccelerator(accelerator: string | undefined): string {
  if (!accelerator) return '';
  const parts = accelerator.replaceAll('\\\\', '\\').split('+');
  const key = parts.pop() ?? '';
  return [...parts.map(modifier => NATIVE_MODIFIERS.get(modifier)), key.toLowerCase()].join('+');
}

function nativeMenuItems(menuSource: string): MenuItem[] {
  const japanese = readTextCatalog(`${REPO}/packages/cli/i18n/ja.json`);
  const item = /\bitem\(\s*app\s*,\s*lang\s*,\s*"([^"]+)"\s*,\s*(?:None|Some\("((?:[^"\\]|\\.)*)"\))/g;
  return [...menuSource.matchAll(item)].map(([, id = '', accelerator]) => ({ id, label: japanese[`desktop.menu.${id}`], key: shortcutOfAccelerator(accelerator) }));
}

function viewMenuSource(menuSource: string): string {
  return menuSource.slice(menuSource.indexOf('fn build_view_menu'), menuSource.indexOf('fn build_app_menu'));
}

const byId = (list: readonly MenuItem[]): MenuItem[] => [...list].sort((left, right) => left.id.localeCompare(right.id));

function assertTheToggleSitsInTheViewMenu(commands: readonly StudioCommand[], menuSource: string): void {
  const toggle = commands.find(command => command.id === TOGGLE);
  assert.ok(toggle, `${TOGGLE} is in the command table`);
  assert.deepEqual(toggle.keys, ['mod+e']);
  assert.equal(toggle.label, TOGGLE_LABEL);
  assert.match(viewMenuSource(menuSource), new RegExp(`"${TOGGLE}"`), 'the toggle sits in the native 表示 menu');
}

test('the native menu and the command table agree on every item and the reading toggle issue 129', async () => {
  const commands = await studioCommandTable();
  const menuSource = fs.readFileSync(`${REPO}/apps/desktop/src-tauri/src/menu.rs`, 'utf-8');
  const native = nativeMenuItems(menuSource).filter(item => item.id !== 'app-quit');
  const table = commands.filter(command => command.menu).map(command => ({ id: command.id, label: command.label, key: command.keys[0] || '' }));
  assert.deepEqual(byId(native), byId(table), 'every menu: true command is a native menu item with the same label and first key');
  assertTheToggleSitsInTheViewMenu(commands, menuSource);
  const everyKey = commands.flatMap(command => command.keys);
  assert.deepEqual(everyKey.filter((key, index) => everyKey.indexOf(key) !== index), [], 'no shortcut is claimed by two commands');
  for (const mode of ['view-mode-edit', 'view-mode-split', 'view-mode-preview']) {
    assert.ok(commands.some(command => command.id === mode && command.menu), `${mode} keeps its toolbar button and menu item`);
  }
});

test('the studio page starts in the reading view so a launched file shows no editor first issue 129', () => {
  const page = fs.readFileSync(`${REPO}/packages/cli/studio/index.html`, 'utf-8');
  assert.match(page, /<div class="st-split" id="st-split" data-mode="preview">/);
  const pressed = [...page.matchAll(/<button type="button" data-view="(\w+)" data-cmd="[^"]+" aria-pressed="(true|false)">/g)];
  assert.deepEqual(pressed.map(([, view, pressedState]) => [view, pressedState]), [['edit', 'false'], ['split', 'false'], ['preview', 'true']]);
});

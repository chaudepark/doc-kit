import assert from 'node:assert/strict';
import fs from 'node:fs';
import { beforeAll, test } from 'vitest';
import { STUDIO_JS_DIR, withStudio } from './studio-dom.ts';
import { LONG_NAME, type Observed, type Row, readTheWorkspace, ruleOf, watchTheSidebar } from './studio-sidebar.ts';

let observed: Observed | null = null;

function studioSidebar(): Observed {
  assert.ok(observed, 'the sidebar was watched');
  return observed;
}

beforeAll(async () => {
  observed = await withStudio({ desktop: readTheWorkspace }, watchTheSidebar);
});

function rowNamed(name: string, kind: Row['kind']): Row {
  const found = studioSidebar().folderOpened.rows.find(each => each.name === name && each.kind === kind);
  assert.ok(found, `the sidebar has the ${kind} ${name}`);
  return found;
}

test('the sidebar opens with the root files and the open file folder shown and every other folder collapsed issue 136', () => {
  const { current, outline } = studioSidebar().folderOpened;
  assert.equal(current, '/w/README.md');
  assert.deepEqual(outline, ['> Design', '> docs', '- README.md *', '- guide.md']);
  assert.deepEqual(studioSidebar().listedWhileANestedFileIsOpen, [
    '> Design',
    'v docs',
    '  v infra',
    `    - ${LONG_NAME}`,
    '    - network.md *',
    '  > minutes',
    '  - index.md',
    '- README.md',
    '- guide.md',
  ], 'a new list opens the folders of the open file, and only those');
});

test('the sidebar nests folders as an indented tree in their real case issue 136', () => {
  assert.deepEqual(studioSidebar().folderOpened.tree, [
    'Design', { hidden: true, rows: ['Spec.md'] },
    'docs', { hidden: true, rows: [
      'infra', { hidden: true, rows: [LONG_NAME, 'network.md'] },
      'minutes', { hidden: true, rows: ['2026-12-01.md'] },
      'index.md',
    ] },
    'README.md',
    'guide.md',
  ]);
  const depths = Object.fromEntries(studioSidebar().folderOpened.rows.map(seen => [String(seen.name), seen.depth] as const));
  assert.deepEqual(depths, { Design: '0', 'Spec.md': '1', docs: '0', infra: '1', [LONG_NAME]: '2', 'network.md': '2', minutes: '1', '2026-12-01.md': '2', 'index.md': '1', 'README.md': '0', 'guide.md': '0' });
  assert.equal(rowNamed('infra', 'folder').title, 'docs/infra', 'hovering a folder shows its whole path');
  assert.equal(rowNamed(LONG_NAME, 'file').title, `/w/docs/infra/${LONG_NAME}`, 'hovering a file shows its whole path');
  const rule = ruleOf('.st-side-folder, .st-side-item');
  assert.match(rule['padding'] ?? '', /var\(--depth\b/, 'each level indents the row');
});

const FOLDER_COUNTS_AND_LABELS: readonly (readonly [string, string, string])[] = [['Design', '1', 'Design, 1 file'], ['docs', '4', 'docs, 4 files'], ['infra', '2', 'infra, 2 files'], ['minutes', '1', 'minutes, 1 file']];

test('folder rows are toggle buttons with a chevron, a folder icon, the file count and a label from the catalog issue 136', () => {
  for (const [name, count, label] of FOLDER_COUNTS_AND_LABELS) {
    const folder = rowNamed(name, 'folder');
    assert.deepEqual([folder.tag, folder.type, folder.className, folder.expanded, folder.count, folder.label], ['button', 'button', 'st-side-folder', 'false', count, label], name);
    assert.deepEqual(folder.icons, ['chevron', 'folder-closed'], name);
  }
  assert.deepEqual(studioSidebar().labels, { en: 'docs, 4 files', ja: 'docs（4 件のファイル）', jaOne: 'Design（1 件のファイル）' }, 'the label follows a language switch');
});

function assertTheFileRowOf(name: string): void {
  const file = rowNamed(name, 'file');
  assert.deepEqual([file.tag, file.type, file.className, file.expanded, file.count, file.label], ['button', 'button', 'st-side-item', null, null, null], name);
  assert.deepEqual(file.icons, ['file'], name);
  assert.equal(file.active, name === 'README.md', name);
}

function assertTheIconsOf(seen: Row): void {
  assert.ok(seen.svgs.length > 0, seen.name ?? 'a row');
  for (const svg of seen.svgs) assert.match(svg, /^<svg class="[^"]+" data-icon="[a-z-]+" viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor"/, `${seen.name}: inline, hidden from screen readers, drawn in the text colour`);
}

test('file rows carry a document icon and the open file keeps its highlight issue 136', () => {
  for (const name of ['Spec.md', LONG_NAME, 'network.md', '2026-12-01.md', 'index.md', 'README.md', 'guide.md']) assertTheFileRowOf(name);
  for (const seen of studioSidebar().folderOpened.rows) assertTheIconsOf(seen);
  const sidebarTree = fs.readFileSync(`${STUDIO_JS_DIR}/sidebar-tree.ts`, 'utf-8');
  assert.doesNotMatch(sidebarTree, /<use\b|<img\b|href=|url\(/, 'the icons are drawn inline and load nothing');
});

test('a click or enter or space toggles a folder and its icon in place issue 136', () => {
  const closed = { expanded: 'false', icons: ['chevron', 'folder-closed'], groupHidden: true };
  const open = { expanded: 'true', icons: ['chevron', 'folder-open'], groupHidden: false };
  assert.deepEqual(studioSidebar().click, [open, closed]);
  assert.deepEqual(studioSidebar().keys, [
    { key: 'Enter', prevented: true, ...open },
    { key: ' ', prevented: true, ...closed },
    { key: 'a', prevented: false, ...closed },
    { key: 'Tab', prevented: false, ...closed },
  ], 'enter and space toggle once: the key is taken so the button does not click as well');
  assert.equal(studioSidebar().keepsTheButton, true, 'a toggle keeps the row, so the keyboard focus stays on it');
});

test('opening a file from the palette a preview link or project search expands its folder issue 136', () => {
  const { fromPalette, fromPreviewLink, fromProjectSearch } = studioSidebar();
  assert.deepEqual(fromPalette, ['> Design', 'v docs', '  > infra', '  v minutes', '    - 2026-12-01.md *', '  - index.md', '- README.md', '- guide.md']);
  assert.deepEqual(fromPreviewLink, ['> Design', 'v docs', '  v infra', `    - ${LONG_NAME}`, '    - network.md *', '  > minutes', '  - index.md', '- README.md', '- guide.md']);
  assert.deepEqual(fromProjectSearch, ['v Design', '  - Spec.md *', '> docs', '- README.md', '- guide.md']);
});

test('filtering the sidebar opens the folders that hold a match issue 136', () => {
  assert.deepEqual(studioSidebar().filtered, ['v docs', '  v minutes', '    - 2026-12-01.md']);
  assert.deepEqual(studioSidebar().filterCleared, ['> Design', 'v docs', '  > infra', '  v minutes', '    - 2026-12-01.md', '  - index.md', '- README.md', '- guide.md']);
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { beforeAll, test } from 'vitest';
import { contrastRatio } from '../../packages/cli/cli/colors.ts';
import { declarations, everyDeclaration, stylesheet } from './css-ast.ts';
import { REPO } from './run.ts';
import { STUDIO_JS_DIR, withStudio } from './studio-dom.ts';

const STUDIO_CSS = fs.readFileSync(`${REPO}/packages/cli/studio/styles/studio.css`, 'utf-8');
const LONG_NAME = 'a-really-long-runbook-name-for-the-network-failover-drill.md';
const WORKSPACE_IN_THE_PATH_ORDER_THE_DESKTOP_LISTS = [
  'Design/Spec.md',
  'README.md',
  'docs/index.md',
  `docs/infra/${LONG_NAME}`,
  'docs/infra/network.md',
  'docs/minutes/2026-12-01.md',
  'guide.md',
];

const FILES = WORKSPACE_IN_THE_PATH_ORDER_THE_DESKTOP_LISTS.map(name => ({ name, path: `/w/${name}` }));
const textOf = el => el?.textContent ?? null;
const isFolder = el => el.hasAttribute('aria-expanded');
const isGroup = el => el.tagName === 'DIV';

function row(el) {
  return {
    kind: isFolder(el) ? 'folder' : 'file',
    tag: el.tagName.toLowerCase(),
    type: el.type,
    name: textOf(el.querySelector(':scope > .st-side-name')),
    count: textOf(el.querySelector(':scope > .st-side-count')),
    depth: el.style.getPropertyValue('--depth'),
    expanded: el.getAttribute('aria-expanded'),
    icons: [...el.querySelectorAll('svg')].map(svg => svg.dataset.icon),
    svgs: el.innerHTML.match(/<svg\b[^>]*>/g) || [],
    label: el.getAttribute('aria-label'),
    title: el.title,
    active: el.classList.contains('active'),
    className: [...el.classList].filter(c => c !== 'active').join(' '),
  };
}

function rowsUnder(parent, shownOnly) {
  return [...parent.children].flatMap(el => rowsOf(el, shownOnly));
}

function rowsOf(el, shownOnly) {
  if (!isGroup(el)) return [el];
  return shownOnly && el.hidden ? [] : rowsUnder(el, shownOnly);
}

const FOLDER_MARKERS = { true: 'v ', false: '> ' };
const marker = r => (r.kind === 'file' ? '- ' : FOLDER_MARKERS[r.expanded]);
const tree = parent => [...parent.children].map(el => (isGroup(el) ? { hidden: el.hidden, rows: tree(el) } : row(el).name));

function sidebarView(studio) {
  const { byId, click, view: window } = studio;
  const sideList = byId('side-list');
  const sideFilter = byId('side-filter');
  const folder = dir => rowsUnder(sideList, false).find(el => isFolder(el) && el.title === dir);
  const seen = dir => ({ expanded: folder(dir).getAttribute('aria-expanded'), icons: row(folder(dir)).icons, groupHidden: folder(dir).nextElementSibling.hidden });
  return {
    sideList,
    folder,
    seen,
    outline: () => rowsUnder(sideList, true).map(row).map(r => '  '.repeat(Number(r.depth)) + marker(r) + r.name + (r.active ? ' *' : '')),
    collapseAll: () => ['Design', 'docs/infra', 'docs/minutes', 'docs'].filter(dir => folder(dir).getAttribute('aria-expanded') === 'true').forEach(dir => click(folder(dir))),
    press(dir, key) {
      folder(dir).focus();
      return { key, prevented: studio.key(key), ...seen(dir) };
    },
    filter(value) {
      sideFilter.value = value;
      sideFilter.dispatchEvent(new window.Event('input', { bubbles: true }));
    },
  };
}

async function openTheWorkspace({ binding, settle }, view) {
  const appState = binding('appState');
  appState.workspaceRoot = '/w';
  await binding('applyOpenedFolder')({ name: 'w', root: '/w', files: FILES }, { skipConfirm: true });
  await settle();
  return { current: appState.currentPath, outline: view.outline(), tree: tree(view.sideList), rows: rowsUnder(view.sideList, false).map(row) };
}

function clickAndPressFolders({ binding, click }, view, out) {
  click(view.folder('Design'));
  out.click = [view.seen('Design')];
  click(view.folder('Design'));
  out.click.push(view.seen('Design'));
  out.keys = ['Enter', ' ', 'a', 'Tab'].map(key => view.press('docs', key));
  const docsButtonBefore = view.folder('docs');
  view.press('docs', 'Enter');
  out.keepsTheButton = view.folder('docs') === docsButtonBefore;
  view.press('docs', 'Enter');
  binding('setDocument')({ name: 'network.md', path: '/w/docs/infra/network.md', text: '# n' });
  click(view.folder('Design'));
  binding('renderSidebar')(FILES);
  out.listedWhileANestedFileIsOpen = view.outline();
}

async function openFromEverywhere({ binding, click, settle }, view, out) {
  view.collapseAll();
  await binding('buildCmdItems')().find(i => i.label.endsWith('docs/minutes/2026-12-01.md')).run();
  await settle();
  out.fromPalette = view.outline();
  view.collapseAll();
  await binding('openPreviewLink')('../infra/network.md');
  await settle();
  out.fromPreviewLink = view.outline();
  view.collapseAll();
  click(binding('projectSearchHitButton')({ name: 'Design/Spec.md', path: '/w/Design/Spec.md', line: 1, preview: 'x' }));
  await settle();
  out.fromProjectSearch = view.outline();
}

function filterAndSwitchLanguage({ binding }, view, out) {
  view.collapseAll();
  view.filter('minutes');
  out.filtered = view.outline();
  view.filter('');
  out.filterCleared = view.outline();
  out.labels = { en: view.folder('docs').getAttribute('aria-label') };
  binding('switchStudioLanguage')('ja');
  out.labels.ja = view.folder('docs').getAttribute('aria-label');
  out.labels.jaOne = view.folder('Design').getAttribute('aria-label');
}

async function watchTheSidebar(studio) {
  const view = sidebarView(studio);
  const out = { folderOpened: await openTheWorkspace(studio, view) };
  clickAndPressFolders(studio, view, out);
  await openFromEverywhere(studio, view, out);
  filterAndSwitchLanguage(studio, view, out);
  return out;
}

const readTheWorkspace = async (command, args) => (command === 'read_text_file' ? `# ${args.path}\n\nText.\n` : null);
let observed = null;
const studioSidebar = () => observed;

beforeAll(async () => {
  observed = await withStudio({ desktop: readTheWorkspace }, watchTheSidebar);
});

const rowNamed = (name, kind) => studioSidebar().folderOpened.rows.find(r => r.name === name && r.kind === kind);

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
  const depths = Object.fromEntries(studioSidebar().folderOpened.rows.map(r => [r.name, r.depth]));
  assert.deepEqual(depths, { Design: '0', 'Spec.md': '1', docs: '0', infra: '1', [LONG_NAME]: '2', 'network.md': '2', minutes: '1', '2026-12-01.md': '2', 'index.md': '1', 'README.md': '0', 'guide.md': '0' });
  assert.equal(rowNamed('infra', 'folder').title, 'docs/infra', 'hovering a folder shows its whole path');
  assert.equal(rowNamed(LONG_NAME, 'file').title, `/w/docs/infra/${LONG_NAME}`, 'hovering a file shows its whole path');
  const rule = ruleOf('.st-side-folder, .st-side-item');
  assert.match(rule.padding, /var\(--depth\b/, 'each level indents the row');
});

test('folder rows are toggle buttons with a chevron, a folder icon, the file count and a label from the catalog issue 136', () => {
  for (const [name, count, label] of [['Design', '1', 'Design, 1 file'], ['docs', '4', 'docs, 4 files'], ['infra', '2', 'infra, 2 files'], ['minutes', '1', 'minutes, 1 file']]) {
    const r = rowNamed(name, 'folder');
    assert.deepEqual([r.tag, r.type, r.className, r.expanded, r.count, r.label], ['button', 'button', 'st-side-folder', 'false', count, label], name);
    assert.deepEqual(r.icons, ['chevron', 'folder-closed'], name);
  }
  assert.deepEqual(studioSidebar().labels, { en: 'docs, 4 files', ja: 'docs（4 件のファイル）', jaOne: 'Design（1 件のファイル）' }, 'the label follows a language switch');
});

test('file rows carry a document icon and the open file keeps its highlight issue 136', () => {
  for (const name of ['Spec.md', LONG_NAME, 'network.md', '2026-12-01.md', 'index.md', 'README.md', 'guide.md']) {
    const r = rowNamed(name, 'file');
    assert.deepEqual([r.tag, r.type, r.className, r.expanded, r.count, r.label], ['button', 'button', 'st-side-item', null, null, null], name);
    assert.deepEqual(r.icons, ['file'], name);
    assert.equal(r.active, name === 'README.md', name);
  }
  for (const r of studioSidebar().folderOpened.rows) {
    assert.ok(r.svgs.length > 0, r.name);
    for (const svg of r.svgs) assert.match(svg, /^<svg class="[^"]+" data-icon="[a-z-]+" viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor"/, `${r.name}: inline, hidden from screen readers, drawn in the text colour`);
  }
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

const ruleOf = selector => declarations(STUDIO_CSS, selector);

test('long names wrap instead of ending in an ellipsis and folder and file rows differ in weight and spacing issue 136', () => {
  const name = ruleOf('.st-side-name');
  assert.equal(name['overflow-wrap'], 'anywhere');
  const [folderRow, fileRow] = [ruleOf('.st-side-folder'), ruleOf('.st-side-item')];
  assert.notEqual(folderRow['font-weight'], fileRow['font-weight']);
  assert.notDeepEqual([folderRow['padding-block'], folderRow['margin-top']], [fileRow['padding-block'], fileRow['margin-top']]);
  assert.match(ruleOf('.st-side-folder[aria-expanded="true"] .st-side-chevron').transform, /rotate\(90deg\)/);
});

const STUDIO_TOKENS = Object.fromEntries(Object.entries(declarations(STUDIO_CSS, ':root')).filter(([name]) => name.startsWith('--')));
const hexOf = rgb => `#${rgb.map(c => Math.round(c).toString(16).padStart(2, '0')).join('')}`;
const rgbOf = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

function surface(token) {
  const value = STUDIO_TOKENS[token];
  const rgba = value.match(/^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/);
  if (!rgba) return value;
  const [r, g, b, a] = rgba.slice(1).map(Number);
  return hexOf(rgbOf(STUDIO_TOKENS['--s1']).map((under, i) => [r, g, b][i] * a + under * (1 - a)));
}

const ICON_COLOURS_AND_THE_ROW_SURFACES_UNDER_THEM = [
  ['.st-side-chevron', ['--s1', '--s2']],
  ['.st-side-folder .st-side-icon', ['--s1', '--s2']],
  ['.st-side-item .st-side-icon', ['--s1', '--s2']],
  ['.st-side-item.active .st-side-icon', ['--acc-bg']],
];

test('sidebar icons take theme colours with at least 3 to 1 contrast on every row surface issue 136', () => {
  assert.deepEqual(everyDeclaration(STUDIO_CSS).filter(([name]) => name === 'color-scheme'), [['color-scheme', 'dark']], 'studio has one theme, dark: a light theme must add its colours to this audit');
  const themed = [];
  stylesheet(STUDIO_CSS).walkAtRules(rule => themed.push(rule.params));
  stylesheet(STUDIO_CSS).walkRules(rule => themed.push(rule.selector));
  assert.deepEqual(themed.filter(text => /prefers-color-scheme|data-theme/.test(text)), []);
  for (const [selector, surfaces] of ICON_COLOURS_AND_THE_ROW_SURFACES_UNDER_THEM) {
    const token = ruleOf(selector).color.match(/^var\((--[\w-]+)\)$/)?.[1];
    assert.ok(token, `${selector} takes its colour from a theme token`);
    for (const under of surfaces) {
      const ratio = contrastRatio(STUDIO_TOKENS[token], surface(under));
      assert.ok(ratio >= 3, `${selector} ${token} on ${under} = ${ratio.toFixed(2)}:1`);
    }
  }
  assert.ok(contrastRatio('#3a3f48', surface('--s1')) < 3, 'the audit fails a dim icon');
});

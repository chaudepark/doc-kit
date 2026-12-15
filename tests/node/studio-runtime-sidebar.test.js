import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { contrastRatio } from '../../packages/cli/cli/css.js';
import { REPO } from './run.js';
import {
  STUDIO_JS_DIR,
  STUDIO_MODULES_THE_NODE_DOM_STUB_REPLACES,
  STUDIO_NODE_DOM_STUB_DESKTOP_WHEN_STUB_TAURI_IS_DEFINED_TRUE,
  runNodeScript,
  shippedStudioJsInManifestOrder,
} from './studio-dom.js';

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

const HARNESS_WITH_A_DOM_STUB_THAT_KEEPS_CHILDREN = String.raw`
const STUB_TAURI = true;
__DOM_STUB__
const plainEl = makeEl;
makeEl = id => {
  const el = plainEl(id);
  const styleProps = {};
  let html = '';
  Object.assign(el, { tag: id, children: [], styleProps, parent: null });
  el.style = { setProperty(k, v) { styleProps[k] = String(v); } };
  el.appendChild = c => { el.children.push(c); c.parent = el; return c; };
  Object.defineProperty(el, 'innerHTML', { get: () => html, set: v => { html = String(v); el.children = []; } });
  const classes = new Set();
  Object.defineProperty(el, 'className', { get: () => [...classes].join(' '), set: v => { classes.clear(); String(v).split(' ').filter(Boolean).forEach(c => classes.add(c)); } });
  el.classList = {
    add: c => classes.add(c),
    remove: c => classes.delete(c),
    contains: c => classes.has(c),
    toggle: (c, on = !classes.has(c)) => { if (on) classes.add(c); else classes.delete(c); return on; },
  };
  el.querySelectorAll = selector => rowsUnder(el, false).filter(x => x.classList.contains(selector.replace(/^\./, '')));
  return el;
};
const FILES = __FILES__.map(name => ({ name, path: '/w/' + name }));
window.__TAURI_INTERNALS__.invoke = async (cmd, args) => (cmd === 'read_text_file' ? '# ' + args.path + '\n\nText.\n' : null);
__MODULES__
editor.setSelectionRange = (s, e) => { editor.selectionStart = s; editor.selectionEnd = e; };
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)); };
const studioReady = async () => { while (!document.documentElement.dataset.studioReady) await new Promise(r => setTimeout(r, 1)); };
const between = (html, re) => (html.match(re) || [])[1] ?? null;
const isFolder = el => el.hasAttribute('aria-expanded');
const row = el => ({
  kind: isFolder(el) ? 'folder' : 'file',
  tag: el.tag,
  type: el.type,
  name: between(el.innerHTML, /<span class="st-side-name">([^<]*)<\/span>/),
  count: between(el.innerHTML, /<span class="st-side-count">([^<]*)<\/span>/),
  depth: el.styleProps['--depth'],
  expanded: el.getAttribute('aria-expanded'),
  icons: [...el.innerHTML.matchAll(/data-icon="([^"]+)"/g)].map(m => m[1]),
  svgs: (el.innerHTML.match(/<svg\b[^>]*>/g) || []),
  label: el.getAttribute('aria-label'),
  title: el.title,
  active: el.classList.contains('active'),
  className: el.className.split(' ').filter(c => c !== 'active').join(' '),
});
const rowsUnder = (parent, shownOnly) => parent.children.flatMap(el => (el.tag === 'div' ? (shownOnly && el.hidden ? [] : rowsUnder(el, shownOnly)) : [el]));
const marker = r => (r.kind === 'file' ? '- ' : r.expanded === 'true' ? 'v ' : '> ');
const outline = () => rowsUnder(sideList, true).map(row).map(r => '  '.repeat(Number(r.depth)) + marker(r) + r.name + (r.active ? ' *' : ''));
const tree = parent => parent.children.map(el => (el.tag === 'div' ? { hidden: el.hidden, rows: tree(el) } : row(el).name));
const folder = dir => rowsUnder(sideList, false).find(el => isFolder(el) && el.title === dir);
const groupOf = b => b.parent.children[b.parent.children.indexOf(b) + 1];
const seen = dir => { const b = folder(dir); return { expanded: b.getAttribute('aria-expanded'), icons: row(b).icons, groupHidden: groupOf(b).hidden }; };
const collapseAll = () => { for (const dir of ['Design', 'docs/infra', 'docs/minutes', 'docs']) if (folder(dir).getAttribute('aria-expanded') === 'true') folder(dir).dispatch('click', {}); };
const press = (dir, key) => {
  const ev = { key, prevented: false, preventDefault() { this.prevented = true; } };
  folder(dir).dispatch('keydown', ev);
  return { key, prevented: ev.prevented, ...seen(dir) };
};
(async () => {
  await studioReady();
  const out = {};
  appState.workspaceRoot = '/w';
  await applyOpenedFolder({ name: 'w', root: '/w', files: FILES }, { skipConfirm: true });
  await settle();
  out.folderOpened = { current: appState.currentPath, outline: outline(), tree: tree(sideList), rows: rowsUnder(sideList, false).map(row) };

  out.click = [];
  folder('Design').dispatch('click', {});
  out.click.push(seen('Design'));
  folder('Design').dispatch('click', {});
  out.click.push(seen('Design'));

  out.keys = [press('docs', 'Enter'), press('docs', ' '), press('docs', 'a'), press('docs', 'Tab')];
  const docsButtonBefore = folder('docs');
  press('docs', 'Enter');
  out.keepsTheButton = folder('docs') === docsButtonBefore;
  press('docs', 'Enter');

  setDocument({ name: 'network.md', path: '/w/docs/infra/network.md', text: '# n' });
  folder('Design').dispatch('click', {});
  renderSidebar(FILES);
  out.listedWhileANestedFileIsOpen = outline();

  collapseAll();
  await buildCmdItems().find(i => i.label.endsWith('docs/minutes/2026-12-01.md')).run();
  await settle();
  out.fromPalette = outline();

  collapseAll();
  await openPreviewLink('../infra/network.md');
  await settle();
  out.fromPreviewLink = outline();

  collapseAll();
  projectSearchHitButton({ name: 'Design/Spec.md', path: '/w/Design/Spec.md', line: 1, preview: 'x' }).dispatch('click', {});
  await settle();
  out.fromProjectSearch = outline();

  collapseAll();
  sideFilter.value = 'minutes';
  sideFilter.dispatch('input', {});
  out.filtered = outline();
  sideFilter.value = '';
  sideFilter.dispatch('input', {});
  out.filterCleared = outline();

  out.labels = { en: folder('docs').getAttribute('aria-label') };
  switchStudioLanguage('ja');
  out.labels.ja = folder('docs').getAttribute('aria-label');
  out.labels.jaOne = folder('Design').getAttribute('aria-label');
  process.stdout.write(JSON.stringify(out), () => process.exit(0));
})().catch(e => { console.error(e); process.exit(1); });
`;

let observed = null;
function studioSidebar() {
  if (observed) return observed;
  const script = Object.entries({
    __DOM_STUB__: STUDIO_NODE_DOM_STUB_DESKTOP_WHEN_STUB_TAURI_IS_DEFINED_TRUE,
    __MODULES__: shippedStudioJsInManifestOrder(STUDIO_MODULES_THE_NODE_DOM_STUB_REPLACES),
    __FILES__: JSON.stringify(WORKSPACE_IN_THE_PATH_ORDER_THE_DESKTOP_LISTS),
  }).reduce((text, [placeholder, value]) => text.replaceAll(placeholder, () => value), HARNESS_WITH_A_DOM_STUB_THAT_KEEPS_CHILDREN);
  const result = runNodeScript(script, 'test_studio_sidebar.cjs');
  assert.equal(result.code, 0, result.stderr.slice(-3000));
  observed = JSON.parse(result.stdout);
  return observed;
}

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
  assert.ok(!Object.values(ruleOf('.st-side-folder')).includes('uppercase'), 'folder names keep their case');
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
  const workspace = fs.readFileSync(`${STUDIO_JS_DIR}/workspace.js`, 'utf-8');
  assert.doesNotMatch(workspace, /<use\b|<img\b|href=|url\(/, 'the icons are drawn inline and load nothing');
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

function ruleOf(selector) {
  const at = STUDIO_CSS.indexOf(`\n${selector} {`);
  assert.ok(at >= 0, `studio.css has no rule ${selector}`);
  const body = STUDIO_CSS.slice(STUDIO_CSS.indexOf('{', at) + 1, STUDIO_CSS.indexOf('}', at));
  return Object.fromEntries(body.split(';').map(d => d.split(':')).filter(p => p.length > 1).map(([k, ...v]) => [k.trim(), v.join(':').trim()]));
}

test('long names wrap instead of ending in an ellipsis and folder and file rows differ in weight and spacing issue 136', () => {
  const name = ruleOf('.st-side-name');
  assert.equal(name['overflow-wrap'], 'anywhere');
  assert.equal(name['text-overflow'], undefined);
  assert.equal(name['white-space'], undefined);
  const [folderRow, fileRow] = [ruleOf('.st-side-folder'), ruleOf('.st-side-item')];
  assert.notEqual(folderRow['font-weight'], fileRow['font-weight']);
  assert.notDeepEqual([folderRow['padding-block'], folderRow['margin-top']], [fileRow['padding-block'], fileRow['margin-top']]);
  assert.match(ruleOf('.st-side-folder[aria-expanded="true"] .st-side-chevron').transform, /rotate\(90deg\)/);
});

const STUDIO_TOKENS = Object.fromEntries([...STUDIO_CSS.match(/:root \{([^}]+)\}/)[1].matchAll(/(--[\w-]+): ([^;]+);/g)].map(m => [m[1], m[2].trim()]));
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
  assert.deepEqual(STUDIO_CSS.match(/color-scheme: *[\w ]+/g), ['color-scheme: dark'], 'studio has one theme, dark: a light theme must add its colours to this audit');
  assert.doesNotMatch(STUDIO_CSS, /prefers-color-scheme|data-theme/);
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

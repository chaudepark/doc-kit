import assert from 'node:assert/strict';
import fs from 'node:fs';
import { type Element, HTMLButtonElement, HTMLElement, HTMLInputElement, SVGElement } from 'happy-dom';
import { declarations } from './css-ast.ts';
import { REPO } from './run.ts';
import { callMethod, listOf, liveRecord, textOf as textOfValue } from './schemas/studio-values.ts';
import { type DesktopInvoke, type Studio } from './studio-dom.ts';

export interface Row {
  readonly kind: 'folder' | 'file';
  readonly tag: string;
  readonly type: string | undefined;
  readonly name: string | null;
  readonly count: string | null;
  readonly depth: string;
  readonly expanded: string | null;
  readonly icons: readonly (string | undefined)[];
  readonly svgs: readonly string[];
  readonly label: string | null;
  readonly title: string;
  readonly active: boolean;
  readonly className: string;
}

type Tree = readonly (string | null | { readonly hidden: boolean; readonly rows: Tree })[];

interface FolderSeen {
  readonly expanded: string | null;
  readonly icons: readonly (string | undefined)[];
  readonly groupHidden: boolean | undefined;
}

interface Pressed extends FolderSeen {
  readonly key: string;
  readonly prevented: boolean;
}

interface FolderOpened {
  readonly current: unknown;
  readonly outline: readonly string[];
  readonly tree: Tree;
  readonly rows: readonly Row[];
}

interface Toggled {
  readonly click: readonly FolderSeen[];
  readonly keys: readonly Pressed[];
  readonly keepsTheButton: boolean;
  readonly listedWhileANestedFileIsOpen: readonly string[];
}

interface OpenedFromEverywhere {
  readonly fromPalette: readonly string[];
  readonly fromPreviewLink: readonly string[];
  readonly fromProjectSearch: readonly string[];
}

interface Filtered {
  readonly filtered: readonly string[];
  readonly filterCleared: readonly string[];
  readonly labels: Readonly<Record<string, string | null>>;
}

export type Observed = { readonly folderOpened: FolderOpened } & Toggled & OpenedFromEverywhere & Filtered;

interface SidebarView {
  readonly sideList: HTMLElement;
  readonly folder: (dir: string) => HTMLElement;
  readonly seen: (dir: string) => FolderSeen;
  readonly outline: () => string[];
  readonly collapseAll: () => void;
  readonly press: (dir: string, key: string) => Pressed;
  readonly filter: (value: string) => void;
}

const STUDIO_CSS = fs.readFileSync(`${REPO}/packages/cli/studio/styles/studio.css`, 'utf-8');
export const LONG_NAME = 'a-really-long-runbook-name-for-the-network-failover-drill.md';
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
const textOf = (element: Element | null): string | null => element?.textContent ?? null;
const isFolder = (element: Element): boolean => element.hasAttribute('aria-expanded');
const isGroup = (element: Element): boolean => element.tagName === 'DIV';
export const ruleOf = (selector: string): Record<string, string> => declarations(STUDIO_CSS, selector);

function htmlElement(element: Element | null | undefined, what: string): HTMLElement {
  assert.ok(element instanceof HTMLElement, `${what} is an HTML element`);
  return element;
}

const iconsOf = (element: Element): (string | undefined)[] => [...element.querySelectorAll('svg')].map(svg => (svg instanceof SVGElement ? svg.dataset['icon'] : undefined));

function row(element: HTMLElement): Row {
  return {
    kind: isFolder(element) ? 'folder' : 'file',
    tag: element.tagName.toLowerCase(),
    type: element instanceof HTMLButtonElement ? element.type : undefined,
    name: textOf(element.querySelector(':scope > .st-side-name')),
    count: textOf(element.querySelector(':scope > .st-side-count')),
    depth: element.style.getPropertyValue('--depth'),
    expanded: element.getAttribute('aria-expanded'),
    icons: iconsOf(element),
    svgs: element.innerHTML.match(/<svg\b[^>]*>/g) || [],
    label: element.getAttribute('aria-label'),
    title: element.title,
    active: element.classList.contains('active'),
    className: [...element.classList].filter(name => name !== 'active').join(' '),
  };
}

function rowsUnder(parent: Element, shownOnly: boolean): HTMLElement[] {
  return [...parent.children].flatMap(element => rowsOf(htmlElement(element, 'a sidebar row'), shownOnly));
}

function rowsOf(element: HTMLElement, shownOnly: boolean): HTMLElement[] {
  if (!isGroup(element)) return [element];
  return shownOnly && element.hidden ? [] : rowsUnder(element, shownOnly);
}

const marker = (seen: Row): string => {
  if (seen.kind === 'file') return '- ';
  return seen.expanded === 'true' ? 'v ' : '> ';
};
const tree = (parent: Element): Tree => [...parent.children].map(element => (isGroup(element) ? { hidden: htmlElement(element, 'a group').hidden, rows: tree(element) } : row(htmlElement(element, 'a row')).name));
const outlineOf = (sideList: Element): string[] => rowsUnder(sideList, true).map(row).map(seen => '  '.repeat(Number(seen.depth)) + marker(seen) + seen.name + (seen.active ? ' *' : ''));

function folderSeen(folder: HTMLElement): FolderSeen {
  return { expanded: folder.getAttribute('aria-expanded'), icons: row(folder).icons, groupHidden: htmlElement(folder.nextElementSibling, 'a folder group').hidden };
}

function sidebarView(studio: Studio): SidebarView {
  const { byId, click, view } = studio;
  const sideList = byId('side-list');
  const sideFilter = byId('side-filter');
  const folder = (dir: string): HTMLElement => htmlElement(rowsUnder(sideList, false).find(element => isFolder(element) && element.title === dir), `the folder ${dir}`);
  const seen = (dir: string): FolderSeen => folderSeen(folder(dir));
  return {
    sideList,
    folder,
    seen,
    outline: () => outlineOf(sideList),
    collapseAll: () => {
      for (const dir of ['Design', 'docs/infra', 'docs/minutes', 'docs'].filter(each => folder(each).getAttribute('aria-expanded') === 'true')) click(folder(dir));
    },
    press(dir, key) {
      folder(dir).focus();
      return { key, prevented: studio.key(key), ...seen(dir) };
    },
    filter(value) {
      assert.ok(sideFilter instanceof HTMLInputElement, '#side-filter is an input');
      sideFilter.value = value;
      sideFilter.dispatchEvent(new view.Event('input', { bubbles: true }));
    },
  };
}

async function openTheWorkspace({ binding, call, settle }: Studio, sidebar: SidebarView): Promise<FolderOpened> {
  const appState = liveRecord(binding('appState'), 'appState');
  appState['workspaceRoot'] = '/w';
  await call('applyOpenedFolder', { name: 'w', root: '/w', files: FILES }, { skipConfirm: true });
  await settle();
  return { current: appState['currentPath'], outline: sidebar.outline(), tree: tree(sidebar.sideList), rows: rowsUnder(sidebar.sideList, false).map(row) };
}

function clickAFolderTwice({ click }: Studio, sidebar: SidebarView): FolderSeen[] {
  click(sidebar.folder('Design'));
  const opened = sidebar.seen('Design');
  click(sidebar.folder('Design'));
  return [opened, sidebar.seen('Design')];
}

function clickAndPressFolders(studio: Studio, sidebar: SidebarView): Toggled {
  const clicked = clickAFolderTwice(studio, sidebar);
  const keys = ['Enter', ' ', 'a', 'Tab'].map(key => sidebar.press('docs', key));
  const docsButtonBefore = sidebar.folder('docs');
  sidebar.press('docs', 'Enter');
  const keepsTheButton = sidebar.folder('docs') === docsButtonBefore;
  sidebar.press('docs', 'Enter');
  studio.call('setDocument', { name: 'network.md', path: '/w/docs/infra/network.md', text: '# n' });
  studio.click(sidebar.folder('Design'));
  studio.call('renderSidebar', FILES);
  return { click: clicked, keys, keepsTheButton, listedWhileANestedFileIsOpen: sidebar.outline() };
}

function paletteItemEndingWith(studio: Studio, ending: string): Record<string, unknown> {
  const item = listOf(studio.call('buildCmdItems'), 'the palette items').map(each => liveRecord(each, 'a palette item')).find(each => textOfValue(each['label'], 'a palette label').endsWith(ending));
  assert.ok(item, `the palette lists ${ending}`);
  return item;
}

function searchHitButton(studio: Studio): Element {
  const button = studio.call('projectSearchHitButton', { name: 'Design/Spec.md', path: '/w/Design/Spec.md', line: 1, preview: 'x' });
  return htmlElement(button instanceof HTMLElement ? button : null, 'a project search hit');
}

async function openFromThePalette(studio: Studio, sidebar: SidebarView): Promise<string[]> {
  sidebar.collapseAll();
  await callMethod(paletteItemEndingWith(studio, 'docs/minutes/2026-12-01.md'), 'run');
  await studio.settle();
  return sidebar.outline();
}

async function openFromEverywhere(studio: Studio, sidebar: SidebarView): Promise<OpenedFromEverywhere> {
  const fromPalette = await openFromThePalette(studio, sidebar);
  sidebar.collapseAll();
  await studio.call('openPreviewLink', '../infra/network.md');
  await studio.settle();
  const fromPreviewLink = sidebar.outline();
  sidebar.collapseAll();
  studio.click(searchHitButton(studio));
  await studio.settle();
  return { fromPalette, fromPreviewLink, fromProjectSearch: sidebar.outline() };
}

function filterAndSwitchLanguage(studio: Studio, sidebar: SidebarView): Filtered {
  sidebar.collapseAll();
  sidebar.filter('minutes');
  const filtered = sidebar.outline();
  sidebar.filter('');
  const filterCleared = sidebar.outline();
  const english = sidebar.folder('docs').getAttribute('aria-label');
  studio.call('switchStudioLanguage', 'ja');
  return { filtered, filterCleared, labels: { en: english, ja: sidebar.folder('docs').getAttribute('aria-label'), jaOne: sidebar.folder('Design').getAttribute('aria-label') } };
}

export async function watchTheSidebar(studio: Studio): Promise<Observed> {
  const sidebar = sidebarView(studio);
  const folderOpened = await openTheWorkspace(studio, sidebar);
  const toggled = clickAndPressFolders(studio, sidebar);
  const opened = await openFromEverywhere(studio, sidebar);
  return { folderOpened, ...toggled, ...opened, ...filterAndSwitchLanguage(studio, sidebar) };
}

export const readTheWorkspace: DesktopInvoke = async (command, args) => (command === 'read_text_file' ? `# ${textOfValue(liveRecord(args, 'read_text_file arguments')['path'], 'the path')}\n\nText.\n` : null);

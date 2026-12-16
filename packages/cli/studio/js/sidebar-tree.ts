import { uiText } from './language.ts';
import { html, type Markup } from './markup.ts';
import type { WorkspaceFile } from './schemas/workspace.ts';

type SidebarFile = WorkspaceFile & { readonly base: string };
type SidebarFolder = { readonly dir: string; readonly name: string; readonly folders: Map<string, SidebarFolder>; readonly files: SidebarFile[]; count: number };

const sidebarIconSvg = (className: string, name: string, paths: readonly string[]): Markup => html`<svg class="${className}" data-icon="${name}" viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${paths.map(path => html`<path d="${path}"/>`)}</svg>`;
const SIDEBAR_ICONS = {
  chevron: sidebarIconSvg('st-side-chevron', 'chevron', ['M6 4l4 4-4 4']),
  folderClosed: sidebarIconSvg('st-side-icon', 'folder-closed', ['M2 4.5A1.5 1.5 0 013.5 3h2.8l1.4 1.5h4.8A1.5 1.5 0 0114 6v5.5a1.5 1.5 0 01-1.5 1.5h-9A1.5 1.5 0 012 11.5v-7z']),
  folderOpen: sidebarIconSvg('st-side-icon', 'folder-open', ['M2 11.5v-7A1.5 1.5 0 013.5 3h2.8l1.4 1.5h4.3A1.5 1.5 0 0113.5 6v1.5', 'M2 11.5l1.6-3.4A1.5 1.5 0 015 7.5h8.7a.8.8 0 01.7 1.1l-1.3 3.3a1.5 1.5 0 01-1.4 1.1H3.5A1.5 1.5 0 012 11.5z']),
  file: sidebarIconSvg('st-side-icon', 'file', ['M4.5 2h4.3L12.5 5.7v6.8a1.5 1.5 0 01-1.5 1.5H4.5A1.5 1.5 0 013 12.5v-9A1.5 1.5 0 014.5 2z', 'M8.5 2v3.5H12', 'M5.5 8.5h4.5M5.5 11h3']),
} as const;

const sideNotice = (key: string): Markup => html`<div class="st-side-empty" data-i18n="${key}">${uiText(key)}</div>`;

function sidebarFoldersAbove(name: string): string[] {
  const parts = name.split('/').slice(0, -1);
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'));
}

const sidebarFolder = (dir: string, name: string): SidebarFolder => ({ dir, name, folders: new Map(), files: [], count: 0 });

function sidebarSubfolder(parent: SidebarFolder, name: string): SidebarFolder {
  const folder = parent.folders.get(name) ?? sidebarFolder(parent.dir ? `${parent.dir}/${name}` : name, name);
  parent.folders.set(name, folder);
  folder.count++;
  return folder;
}

function placeInSidebarTree(root: SidebarFolder, file: WorkspaceFile): void {
  const parts = file.name.split('/');
  const base = parts.pop() ?? '';
  const folder = parts.reduce(sidebarSubfolder, root);
  folder.files.push({ ...file, base });
}

function sidebarTree(files: readonly WorkspaceFile[]): SidebarFolder {
  const root = sidebarFolder('', '');
  files.forEach(file => placeInSidebarTree(root, file));
  return root;
}

export { type SidebarFile, type SidebarFolder, SIDEBAR_ICONS, sideNotice, sidebarFolder, sidebarFoldersAbove, sidebarIconSvg, sidebarSubfolder, sidebarTree };

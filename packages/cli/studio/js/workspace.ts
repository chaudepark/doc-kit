import { showText, studioLang, uiCount, uiText } from './language.ts';
import { editText, editor, setEditorText } from './editor.ts';
import { updateHistUI } from './history.ts';
import { html, unwrapMarkup } from './markup.ts';
import { STUDIO_TEMPLATES, presetText } from './presets.ts';
import { render } from './preview.ts';
import { type WorkspaceFile, workspaceTextFrom } from './schemas/workspace.ts';
import { SIDEBAR_ICONS, type SidebarFile, type SidebarFolder, sideNotice, sidebarFoldersAbove, sidebarTree } from './sidebar-tree.ts';
import { IS_TAURI, appState, errorText, setFileMeta, setViewMode, showToast, sideFilter, sideList, sideTitle, studioApiHeaders, tauriInvoke, viewForDocument } from './state.ts';

type SidebarFolderRow = { readonly button: HTMLButtonElement; readonly group: HTMLElement; readonly folder: SidebarFolder };
type DocumentToShow = {
  readonly name?: string;
  readonly path?: string | null;
  readonly handle?: unknown;
  readonly text?: string;
  readonly dirty?: boolean;
  readonly toast?: string;
  readonly keepHistory?: boolean;
  readonly existingFile?: boolean;
};
type OpenChoice = { readonly skipConfirm?: boolean };
type IncomingFile = OpenChoice & { readonly handle?: unknown };

let sidebarOpenFolders = new Set<string>();

function sidebarFoldersHoldingTheOpenFile(): string[] {
  const open = appState.workspaceFiles.find(file => Boolean(appState.currentPath) && file.path === appState.currentPath);
  return open ? sidebarFoldersAbove(open.name) : [];
}

function startSidebarWithTheOpenFileFolderShown(files: readonly WorkspaceFile[]): void {
  appState.workspaceFiles = files;
  sidebarOpenFolders = new Set(sidebarFoldersHoldingTheOpenFile());
}

const sidebarFilterQuery = (): string => (sideFilter.value || '').trim().toLowerCase();

function sidebarFilesMatchingFilter(): readonly WorkspaceFile[] {
  const query = sidebarFilterQuery();
  return query ? appState.workspaceFiles.filter(file => file.name.toLowerCase().includes(query)) : appState.workspaceFiles;
}

const sidebarNothingToListNotice = (): ReturnType<typeof sideNotice> => sideNotice(appState.workspaceFiles.length ? 'sidebar.noMatch' : 'sidebar.noFiles');

function sidebarRowButton(className: string, depth: number, title: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.title = title;
  button.style.setProperty('--depth', String(depth));
  return button;
}

function sidebarFileButton(file: SidebarFile, depth: number): HTMLButtonElement {
  const button = sidebarRowButton('st-side-item' + (file.path === appState.currentPath ? ' active' : ''), depth, file.path);
  button.innerHTML = unwrapMarkup(html`${SIDEBAR_ICONS.file}<span class="st-side-name">${file.base || file.name}</span>`);
  button.addEventListener('click', () => openByPath(file.path, file.name));
  return button;
}

function toggleSidebarFolder(dir: string): boolean {
  if (sidebarOpenFolders.delete(dir)) return false;
  sidebarOpenFolders.add(dir);
  return true;
}

function showSidebarFolder({ button, group, folder }: SidebarFolderRow, open: boolean): void {
  button.setAttribute('aria-expanded', open ? 'true' : 'false');
  button.innerHTML = unwrapMarkup(html`${SIDEBAR_ICONS.chevron}${open ? SIDEBAR_ICONS.folderOpen : SIDEBAR_ICONS.folderClosed}<span class="st-side-name">${folder.name}</span><span class="st-side-count">${folder.count}</span>`);
  group.hidden = !open;
}

function toggleSidebarFolderOnEnterOrSpace(event: KeyboardEvent, row: SidebarFolderRow): void {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  showSidebarFolder(row, toggleSidebarFolder(row.folder.dir));
}

function sidebarFolderButton(folder: SidebarFolder, depth: number, group: HTMLElement): HTMLButtonElement {
  const button = sidebarRowButton('st-side-folder', depth, folder.dir);
  const row = { button, group, folder };
  button.setAttribute('aria-label', uiCount('sidebar.folder', folder.count, { name: folder.name }));
  showSidebarFolder(row, sidebarOpenFolders.has(folder.dir));
  button.addEventListener('click', () => showSidebarFolder(row, toggleSidebarFolder(folder.dir)));
  button.addEventListener('keydown', event => toggleSidebarFolderOnEnterOrSpace(event, row));
  return button;
}

function appendSidebarFolder(parent: HTMLElement, folder: SidebarFolder, depth: number): void {
  const group = document.createElement('div');
  group.className = 'st-side-children';
  parent.appendChild(sidebarFolderButton(folder, depth, group));
  parent.appendChild(group);
  appendSidebarRows(group, folder, depth + 1);
}

function appendSidebarRows(parent: HTMLElement, folder: SidebarFolder, depth: number): void {
  folder.folders.forEach(sub => appendSidebarFolder(parent, sub, depth));
  folder.files.forEach(file => parent.appendChild(sidebarFileButton(file, depth)));
}

function renderSidebar(files?: readonly WorkspaceFile[], folderName?: string): void {
  if (files !== undefined) startSidebarWithTheOpenFileFolderShown(files);
  if (folderName) showText(sideTitle, folderName);
  if (appState.sideTab !== 'files') return;
  const list = sidebarFilesMatchingFilter();
  if (!list.length) {
    sideList.innerHTML = unwrapMarkup(sidebarNothingToListNotice());
    return;
  }
  sideList.innerHTML = '';
  appendSidebarRows(sideList, sidebarTree(list), 0);
}

function revealOpenFileInSidebar(): void {
  const closed = sidebarFoldersHoldingTheOpenFile().filter(dir => !sidebarOpenFolders.has(dir));
  if (!closed.length) return;
  closed.forEach(dir => sidebarOpenFolders.add(dir));
  renderSidebar();
}

function openSidebarFoldersHoldingAMatch(): void {
  if (!sidebarFilterQuery()) return;
  sidebarFilesMatchingFilter().forEach(file => sidebarFoldersAbove(file.name).forEach(dir => sidebarOpenFolders.add(dir)));
}

async function desktopConfirmsDiscard(kind: string): Promise<boolean> {
  try {
    return Boolean(await tauriInvoke('confirm_discard_unsaved', { kind }));
  } catch (error) {
    showToast(uiText('toast.confirmFailed', { error: errorText(error) }));
    return false;
  }
}

async function confirmDiscardUnsaved(kind = 'discard'): Promise<boolean> {
  if (!appState.isDirty) return true;
  if (IS_TAURI) return desktopConfirmsDiscard(kind);
  const question = uiText(kind === 'replace' ? 'confirm.replace' : 'confirm.discard');
  return typeof window.confirm === 'function' ? window.confirm(question) : true;
}

function replaceEditorText(text: string, keepHistory: boolean | undefined): void {
  if (keepHistory) editText(text, [0, editor.value.length], [0, 0]);
  else setEditorText(text);
}

function announceDocument(toast: string | undefined, keepHistory: boolean | undefined): void {
  if (!toast) return;
  showToast(keepHistory ? uiText('toast.undoable', { action: toast }) : toast);
}

function setDocument({ name, path, handle, text = '', dirty, toast, keepHistory, existingFile = false }: DocumentToShow = {}): void {
  appState.docSeq++;
  appState.fileHandle = handle || null;
  setViewMode(viewForDocument(text, existingFile));
  replaceEditorText(text, keepHistory);
  setFileMeta(name || 'untitled.md', path || null, Boolean(dirty));
  revealOpenFileInSidebar();
  updateHistUI();
  render();
  announceDocument(toast, keepHistory);
}

async function newDocument(): Promise<boolean> {
  if (!(await confirmDiscardUnsaved('replace'))) return false;
  setDocument({ name: 'untitled.md', path: null, handle: null, text: presetText('blank'), dirty: false, toast: uiText('toast.newDocument'), keepHistory: true });
  return true;
}

async function loadPreset(name: string, toast = uiText('toast.template'), lang = studioLang): Promise<boolean> {
  if (!STUDIO_TEMPLATES.has(name)) return false;
  if (!(await confirmDiscardUnsaved('replace'))) return false;
  setDocument({ name: 'untitled.md', path: null, handle: null, text: presetText(name, lang), dirty: false, toast, keepHistory: true });
  return true;
}

async function readWorkspaceFileText(path: string): Promise<string> {
  if (IS_TAURI) return workspaceTextFrom(await tauriInvoke('read_text_file', { path }));
  if (!appState.isStudioServer) return '';
  const response = await fetch('/__api/file?path=' + encodeURIComponent(path), { headers: studioApiHeaders() });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.text();
}

async function openByPath(path: string, name?: string, { skipConfirm = false }: OpenChoice = {}): Promise<boolean> {
  if (!skipConfirm && !(await confirmDiscardUnsaved('discard'))) return false;
  try {
    const text = await readWorkspaceFileText(path);
    setDocument({ name: name || path.split(/[\\/]/).pop() || '', path, handle: null, text, dirty: false, existingFile: true });
    return true;
  } catch (error) {
    showToast(uiText('toast.readFailed', { error: errorText(error) }));
    return false;
  }
}

const markdownFileDocument = (name: string, text: string, handle: unknown): DocumentToShow => ({ name, path: null, handle: handle || null, text, dirty: false, toast: uiText('toast.opened', { name }), keepHistory: false, existingFile: true });

async function loadIncomingText(name: string, text: string, { handle = null, skipConfirm = false }: IncomingFile = {}): Promise<boolean> {
  if (!skipConfirm && !(await confirmDiscardUnsaved('discard'))) return false;
  setDocument(markdownFileDocument(name, text, handle));
  return true;
}

sideFilter.addEventListener('input', () => {
  openSidebarFoldersHoldingAMatch();
  renderSidebar();
});

export { type DocumentToShow, confirmDiscardUnsaved, loadIncomingText, loadPreset, markdownFileDocument, newDocument, openByPath, readWorkspaceFileText, renderSidebar, revealOpenFileInSidebar, setDocument, sidebarFilesMatchingFilter, sidebarFilterQuery };

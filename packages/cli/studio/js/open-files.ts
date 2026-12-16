import { uiCount, uiText } from './language.ts';
import { closeMenus } from './menus.ts';
import { presetText } from './presets.ts';
import { setSideTab } from './project-search.ts';
import { taggedPageElement } from './schemas/page.ts';
import { hasFilePicker, pickFileToOpen } from './schemas/pickers.ts';
import { type OpenOptions, type OpenedFile, type OpenedFolder, type WorkspaceFile, openedFileFrom, openedFolderFrom, serverListingFrom } from './schemas/workspace.ts';
import { IS_TAURI, appState, bodyEl, errorText, showToast, sideFilter, studioApiHeaders, tauriInvoke } from './state.ts';
import { confirmDiscardUnsaved, loadIncomingText, openByPath, renderSidebar, setDocument } from './workspace.ts';

const fileInput = taggedPageElement('input', 'file-in');
const MARKDOWN_TO_OPEN = { types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md', '.markdown'], 'text/plain': ['.txt'] } }] };

const userClosedFilePicker = (error: unknown): boolean => typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError';

function noteIgnoredPaths(count = 0): void {
  if (count > 0) showToast(uiCount('toast.ignoredPaths', count));
}

function readmeOrFirstFile(files: readonly WorkspaceFile[]): WorkspaceFile | undefined {
  return files.find(file => /^readme\.md$/i.test(file.name)) || files[0];
}

function showOpenedFolderInSidebar(folder: OpenedFolder): void {
  if (folder.root) appState.workspaceRoot = folder.root;
  bodyEl.classList.remove('no-side');
  sideFilter.value = '';
  setSideTab('files');
  renderSidebar(folder.files, folder.name);
  const opened = { name: folder.name, count: folder.files.length };
  showToast(folder.truncated ? uiText('toast.folderOpenedPartly', opened) : uiCount('toast.folderOpened', opened.count, opened));
}

async function applyOpenedFolder(folder: OpenedFolder | undefined, { skipConfirm = false }: OpenOptions = {}): Promise<boolean> {
  if (!folder) return false;
  if (!skipConfirm && !(await confirmDiscardUnsaved('discard'))) return false;
  showOpenedFolderInSidebar(folder);
  const pick = readmeOrFirstFile(folder.files);
  if (pick && (await openByPath(pick.path, pick.name, { skipConfirm: true }))) return true;
  setDocument({ name: 'untitled.md', text: presetText('blank') });
  return true;
}

async function openMarkdownFilePayload(payload: OpenedFile, opts: OpenOptions): Promise<void> {
  if (!opts.skipConfirm && !(await confirmDiscardUnsaved('discard'))) return;
  setDocument({ name: payload.name, path: payload.path, handle: null, text: payload.content, dirty: false, toast: uiText('toast.opened', { name: payload.name }), existingFile: true });
  noteIgnoredPaths(opts.ignored);
}

async function pickAndOpenFileInDesktopApp(): Promise<void> {
  if (!(await confirmDiscardUnsaved('discard'))) return;
  let picked: unknown = null;
  try {
    picked = await tauriInvoke('pick_open_file');
  } catch (error) {
    showToast(uiText('toast.openFailed', { error: errorText(error) }));
  }
  const file = openedFileFrom(picked);
  if (file) await openMarkdownFilePayload(file, { skipConfirm: true });
}

async function pickAndOpenFileInBrowser(): Promise<void> {
  if (!(await confirmDiscardUnsaved('discard'))) return;
  try {
    const picked = await pickFileToOpen(MARKDOWN_TO_OPEN);
    await loadIncomingText(picked.name, picked.text, { handle: picked.handle, skipConfirm: true });
  } catch (error) {
    if (!userClosedFilePicker(error)) showToast(uiText('toast.openFailed', { error: errorText(error) }));
  }
}

async function openFile(): Promise<void> {
  closeMenus();
  if (IS_TAURI) {
    await pickAndOpenFileInDesktopApp();
    return;
  }
  if (hasFilePicker('showOpenFilePicker')) {
    await pickAndOpenFileInBrowser();
    return;
  }
  fileInput.click();
}

async function pickAndOpenFolderInDesktopApp(): Promise<void> {
  if (!(await confirmDiscardUnsaved('discard'))) return;
  let picked: unknown = null;
  try {
    picked = await tauriInvoke('pick_open_folder');
  } catch (error) {
    showToast(uiText('toast.openFailed', { error: errorText(error) }));
  }
  const folder = openedFolderFrom(picked);
  if (folder) await applyOpenedFolder(folder, { skipConfirm: true });
}

async function listStudioServerFolderInSidebar(): Promise<void> {
  try {
    const response = await fetch('/__api/files', { headers: studioApiHeaders() });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const listed: unknown = await response.json();
    const listing = serverListingFrom(listed);
    bodyEl.classList.remove('no-side');
    renderSidebar(listing?.files, listing?.root);
  } catch (error) {
    showToast(uiText('toast.listFailed', { error: errorText(error) }));
  }
}

async function openFolder(): Promise<void> {
  closeMenus();
  if (IS_TAURI) {
    await pickAndOpenFolderInDesktopApp();
    return;
  }
  if (appState.isStudioServer) {
    await listStudioServerFolderInSidebar();
    return;
  }
  showToast(uiText('unavailable.folders'));
}

export { applyOpenedFolder, fileInput, noteIgnoredPaths, openFile, openFolder, openMarkdownFilePayload, readmeOrFirstFile, userClosedFilePicker };

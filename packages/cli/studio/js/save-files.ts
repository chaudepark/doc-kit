import { uiText } from './language.ts';
import { editor } from './editor.ts';
import { closeMenus } from './menus.ts';
import { userClosedFilePicker } from './open-files.ts';
import { canWriteInPlace, hasFilePicker, pickFileToSave, pickedFileName, writeToFileHandle } from './schemas/pickers.ts';
import { savedFileFrom } from './schemas/workspace.ts';
import { IS_TAURI, appState, errorText, markDirty, setFileMeta, showToast, studioApiHeaders, tauriInvoke } from './state.ts';

type TrackedSave = {
  readonly content: string;
  readonly markCleanIfStillSameDocumentAndText: () => void;
  readonly showSavedFileIfStillSameDocument: (newName: string, newPath: string | null, newHandle: unknown) => void;
};
type Saver = (saving: TrackedSave) => Promise<void>;

const OBJECT_URL_LIFETIME_MS = 1000;
const MARKDOWN_TO_SAVE = { types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md'] } }] };

function downloadBlob(name: string, blob: Blob): void {
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), OBJECT_URL_LIFETIME_MS);
}

function trackSaveOfCurrentText(content: string): TrackedSave {
  const startDoc = appState.docSeq;
  return {
    content,
    markCleanIfStillSameDocumentAndText: () => {
      if (appState.docSeq === startDoc && editor.value === content) markDirty(false);
    },
    showSavedFileIfStillSameDocument: (newName, newPath, newHandle) => {
      if (appState.docSeq !== startDoc) return;
      const unchanged = editor.value === content;
      if (newHandle !== undefined) appState.fileHandle = newHandle;
      setFileMeta(newName, newPath, !unchanged);
    },
  };
}

const savesInPlaceOnStudioServer = (): boolean => Boolean(appState.isStudioServer && appState.currentPath);
const savesInPlaceToOpenedFileHandle = (): boolean => canWriteInPlace(appState.fileHandle);

async function saveInPlaceInDesktopApp(path: string, saving: TrackedSave): Promise<void> {
  await tauriInvoke('write_text_file', { path, content: saving.content });
  saving.markCleanIfStillSameDocumentAndText();
  showToast(uiText('toast.saved'));
}

async function saveFileInDesktopApp(asNew: boolean, saving: TrackedSave): Promise<void> {
  if (!asNew && appState.currentPath) {
    await saveInPlaceInDesktopApp(appState.currentPath, saving);
    return;
  }
  const saved = savedFileFrom(await tauriInvoke('pick_save_file', { defaultName: appState.currentName, content: saving.content }));
  if (!saved) return;
  saving.showSavedFileIfStillSameDocument(saved.name, saved.path, null);
  showToast(uiText('toast.savedAs', { name: saved.name }));
}

async function saveFileOnStudioServer(saving: TrackedSave): Promise<void> {
  try {
    const response = await fetch('/__api/file', {
      method: 'POST',
      headers: studioApiHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ path: appState.currentPath, content: saving.content }),
    });
    if (!response.ok) {
      showToast(uiText('toast.saveFailedHttp', { status: response.status }));
      return;
    }
    saving.markCleanIfStillSameDocumentAndText();
    showToast(uiText('toast.saved'));
  } catch (error) {
    showToast(uiText('toast.saveFailed', { error: errorText(error) }));
  }
}

async function saveFileToOpenedFileHandle(saving: TrackedSave): Promise<void> {
  await writeToFileHandle(appState.fileHandle, saving.content);
  saving.markCleanIfStillSameDocumentAndText();
  showToast(uiText('toast.saved'));
}

async function saveFileWithBrowserPicker(saving: TrackedSave): Promise<void> {
  const handle = await pickFileToSave({ suggestedName: appState.currentName, ...MARKDOWN_TO_SAVE });
  await writeToFileHandle(handle, saving.content);
  saving.showSavedFileIfStillSameDocument(pickedFileName(handle), null, handle);
  showToast(uiText('toast.savedAs', { name: pickedFileName(handle) }));
}

async function downloadMarkdown(saving: TrackedSave): Promise<void> {
  downloadBlob(appState.currentName, new Blob([saving.content], { type: 'text/markdown;charset=utf-8' }));
  saving.markCleanIfStillSameDocumentAndText();
  showToast(uiText('toast.downloaded', { name: appState.currentName }));
}

function saverFor(asNew: boolean): Saver {
  if (IS_TAURI) return saving => saveFileInDesktopApp(asNew, saving);
  if (!asNew && savesInPlaceOnStudioServer()) return saveFileOnStudioServer;
  if (!asNew && savesInPlaceToOpenedFileHandle()) return saveFileToOpenedFileHandle;
  if (hasFilePicker('showSaveFilePicker')) return saveFileWithBrowserPicker;
  return downloadMarkdown;
}

async function saveFileNow(forceSaveAs: unknown): Promise<void> {
  const asNew = forceSaveAs === true;
  const saving = trackSaveOfCurrentText(editor.value);
  await saverFor(asNew)(saving);
}

async function saveFile(forceSaveAs: unknown = false): Promise<void> {
  closeMenus();
  try {
    await saveFileNow(forceSaveAs);
  } catch (error) {
    if (!userClosedFilePicker(error)) showToast(uiText('toast.saveFailed', { error: errorText(error) }));
  }
}

async function saveFileAs(): Promise<void> {
  await saveFile(true);
}

async function exportHtmlInDesktopApp(htmlName: string): Promise<void> {
  try {
    const saved = savedFileFrom(await tauriInvoke('pick_save_html', { defaultName: htmlName, content: appState.lastHtml }));
    if (saved) showToast(uiText('toast.exported', { name: saved.name }));
  } catch (error) {
    showToast(uiText('toast.exportFailed', { error: errorText(error) }));
  }
}

async function exportHtml(): Promise<void> {
  closeMenus();
  const htmlName = appState.currentName.replace(/\.(md|markdown|txt)$/i, '') + '.html';
  if (IS_TAURI) {
    await exportHtmlInDesktopApp(htmlName);
    return;
  }
  downloadBlob(htmlName, new Blob([appState.lastHtml], { type: 'text/html;charset=utf-8' }));
  showToast(uiText('toast.exported', { name: htmlName }));
}

export { downloadBlob, exportHtml, saveFile, saveFileAs, saveFileNow, trackSaveOfCurrentText };

import { i18nLanguages, i18nText } from './i18n.ts';
import { automaticStudioLanguage, chooseStudioLanguage, showUiText, studioLangChoice, tellDesktopTheStudioLanguage, translateStudioPage, uiText } from './language.ts';
import { type StudioCommand, closeCmd, commandForKey, refreshCommandUi, renderCmdList, runCommand } from './commands.ts';
import { closeFind, findBar } from './find.ts';
import { closeLinkConfirm, confirmLinkOpen } from './links.ts';
import { html, unwrapMarkup } from './markup.ts';
import { closeMenus } from './menus.ts';
import { applyOpenedFolder, fileInput, noteIgnoredPaths, openMarkdownFilePayload } from './open-files.ts';
import { presetText } from './presets.ts';
import { render } from './preview.ts';
import { exposeNativeBridge } from './schemas/desktop.ts';
import { pageElement, taggedPageElement } from './schemas/page.ts';
import { forgetBrowserDraftAndLastFolder, savedBrowserDraft } from './schemas/settings.ts';
import { type OpenedFolder, type ServerListing, initialTargetFrom, serverListingFrom } from './schemas/workspace.ts';
import { keyMatches } from './shortcuts.ts';
import { closeSlash } from './slash.ts';
import { IS_TAURI, STUDIO_TOKEN, appState, bodyEl, cmdBg, docPop, dropEl, envBadge, errorText, linkCancelButton, linkMod, showToast, studioApiHeaders, tauriInvoke, trapTab } from './state.ts';
import { loadIncomingText, openByPath, renderSidebar, setDocument } from './workspace.ts';

const langPick = taggedPageElement('select', 'lang-pick');

let dragDepth = 0;

async function loadTheIncomingFile(file: File): Promise<void> {
  try {
    await loadIncomingText(file.name, await file.text());
  } catch (error) {
    showToast(uiText('toast.openFailed', { error: errorText(error) }));
  }
}

async function openTheChosenFile(): Promise<void> {
  const file = fileInput.files?.[0];
  if (!file) return;
  await loadTheIncomingFile(file);
  fileInput.value = '';
}

function trapTabInTheLinkDialog(event: KeyboardEvent): void {
  const dialog = linkMod.querySelector('[role=alertdialog]');
  if (dialog) trapTab(event, dialog);
}

linkCancelButton.addEventListener('click', closeLinkConfirm);
taggedPageElement('button', 'link-open').addEventListener('click', confirmLinkOpen);
linkMod.addEventListener('keydown', trapTabInTheLinkDialog);
fileInput.addEventListener('change', openTheChosenFile);

exposeNativeBridge({
  drag(shown) {
    dropEl.classList.toggle('open', shown);
  },
  notice(message) {
    showToast(message);
  },
  async openFolder(payload, opts) {
    if (await applyOpenedFolder(payload, opts)) noteIgnoredPaths(opts.ignored);
  },
  async openFile(payload, opts) {
    if (!payload) return;
    await openMarkdownFilePayload(payload, opts);
  },
  action(id) {
    runCommand(id);
  },
});

function droppedAFolder(event: DragEvent): boolean {
  const entry = event.dataTransfer?.items[0]?.webkitGetAsEntry?.();
  return Boolean(entry && entry.isDirectory);
}

function showTheDropZone(event: DragEvent): void {
  event.preventDefault();
  dragDepth++;
  dropEl.classList.add('open');
}

function hideTheDropZoneOnceLeft(): void {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) dropEl.classList.remove('open');
}

async function openTheDroppedFile(event: DragEvent): Promise<void> {
  event.preventDefault();
  dragDepth = 0;
  dropEl.classList.remove('open');
  if (droppedAFolder(event)) {
    showToast(uiText('toast.folderDropped'));
    return;
  }
  const file = event.dataTransfer?.files[0];
  if (file) await loadTheIncomingFile(file);
}

function warnBeforeLeavingUnsavedEdits(event: BeforeUnloadEvent): void {
  if (!appState.isDirty) return;
  event.preventDefault();
  event.returnValue = '';
}

function wireBrowserFileDropAndUnsavedChangesWarning(): void {
  if (IS_TAURI) return;
  window.addEventListener('dragenter', showTheDropZone);
  window.addEventListener('dragover', event => event.preventDefault());
  window.addEventListener('dragleave', hideTheDropZoneOnceLeft);
  window.addEventListener('drop', openTheDroppedFile);
  window.addEventListener('beforeunload', warnBeforeLeavingUnsavedEdits);
}
wireBrowserFileDropAndUnsavedChangesWarning();

function closeEverythingOpenOnEscape(): void {
  closeMenus();
  closeSlash();
  if (findBar.classList.contains('open')) closeFind();
  docPop.classList.remove('open');
  if (linkMod.classList.contains('open')) closeLinkConfirm();
  if (cmdBg.classList.contains('open')) closeCmd();
}

function nativeMenuRunsThisShortcut(command: StudioCommand, event: KeyboardEvent): boolean {
  const firstKey = command.keys?.[0];
  return Boolean(IS_TAURI && command.menu && firstKey !== undefined && keyMatches(firstKey, event));
}

const shortcutIsSwitchedOffHere = (command: StudioCommand): boolean => Boolean(command.keyWhen) && !command.keyWhen?.();

function runTheShortcutsCommand(event: KeyboardEvent): void {
  const command = commandForKey(event);
  if (!command || shortcutIsSwitchedOffHere(command)) return;
  event.stopPropagation();
  if (nativeMenuRunsThisShortcut(command, event)) return;
  event.preventDefault();
  runCommand(command.id);
}

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') closeEverythingOpenOnEscape();
});
document.addEventListener('keydown', runTheShortcutsCommand, true);

function languagePickerOptions(): Array<readonly [string, string]> {
  const automatic = uiText('language.auto', { name: i18nText(automaticStudioLanguage(), 'language.name') });
  return [['', automatic], ...i18nLanguages().map(lang => [lang, i18nText(lang, 'language.name')] as const)];
}

function fillLanguagePicker(): void {
  langPick.innerHTML = unwrapMarkup(html`${languagePickerOptions().map(([value, name]) => html`<option value="${value}"${value === studioLangChoice ? html` selected` : ''}>${name}</option>`)}`);
  langPick.value = studioLangChoice;
}

function showStudioInItsLanguage(): void {
  translateStudioPage();
  fillLanguagePicker();
  tellDesktopTheStudioLanguage();
}

function rewriteTextBuiltFromTheCatalog(): void {
  if (cmdBg.classList.contains('open')) renderCmdList();
  closeSlash();
  if (appState.workspaceFiles.length) renderSidebar();
  render();
}

function switchStudioLanguage(choice: string): void {
  chooseStudioLanguage(choice);
  showStudioInItsLanguage();
  rewriteTextBuiltFromTheCatalog();
}
langPick.addEventListener('change', () => switchStudioLanguage(langPick.value));

showStudioInItsLanguage();
refreshCommandUi();

async function openDesktopLaunchFolder(init: OpenedFolder & { readonly ignored?: number }): Promise<void> {
  if (await applyOpenedFolder(init)) noteIgnoredPaths(init.ignored);
}

async function openedDesktopLaunchTarget(): Promise<boolean> {
  try {
    const init = initialTargetFrom(await tauriInvoke('get_initial_target'));
    if (init?.kind === 'folder') {
      await openDesktopLaunchFolder(init);
      return true;
    }
    if (init?.kind === 'file') {
      await openMarkdownFilePayload(init, { ignored: init.ignored });
      return true;
    }
  } catch (error) {
    showToast(uiText('toast.openFailed', { error: errorText(error) }));
  }
  return false;
}

async function startDesktopStudio(): Promise<void> {
  showUiText(envBadge, 'env.desktop');
  pageElement('stat-sec').hidden = false;
  forgetBrowserDraftAndLastFolder();
  if (await openedDesktopLaunchTarget()) return;
  setDocument({ name: 'untitled.md', path: null, handle: null, text: presetText('guide'), dirty: false });
}

const servedByStudioServer = (): boolean => Boolean(location.protocol.startsWith('http') && STUDIO_TOKEN);

async function openedStudioServerListing(listing: ServerListing | undefined): Promise<boolean> {
  appState.isStudioServer = true;
  refreshCommandUi();
  showUiText(envBadge, 'env.local');
  bodyEl.classList.remove('no-side');
  renderSidebar(listing?.files, listing?.root);
  if (!listing?.active) return false;
  await openByPath(listing.active.path, listing.active.name);
  return true;
}

async function openedStudioServerWorkspaceDocument(): Promise<boolean> {
  try {
    const response = await fetch('/__api/files', { headers: studioApiHeaders() });
    if (!response.ok) return false;
    const listed: unknown = await response.json();
    return await openedStudioServerListing(serverListingFrom(listed));
  } catch {
    return false;
  }
}

async function startStudio(): Promise<void> {
  if (IS_TAURI) {
    await startDesktopStudio();
    return;
  }
  if (servedByStudioServer() && (await openedStudioServerWorkspaceDocument())) return;
  setDocument({ name: 'untitled.md', path: null, handle: null, text: savedBrowserDraft() || presetText('guide'), dirty: false });
}

startStudio().then(
  () => {
    document.documentElement.dataset['studioReady'] = '1';
  },
  error => {
    document.documentElement.dataset['studioReady'] = 'error';
    console.error(error);
  },
);

export { closeEverythingOpenOnEscape, droppedAFolder, languagePickerOptions, showStudioInItsLanguage, startStudio, switchStudioLanguage };

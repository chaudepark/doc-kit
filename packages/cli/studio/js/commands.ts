import { I18N_BASE_LANGUAGE } from './i18n.ts';
import { showUiText, uiText } from './language.ts';
import { editor } from './editor.ts';
import { openFind } from './find.ts';
import { doRedo, doUndo } from './history.ts';
import { setEditorZoom } from './marks.ts';
import { html, unwrapMarkup, type Markup } from './markup.ts';
import { closeMenus } from './menus.ts';
import { openFile, openFolder } from './open-files.ts';
import { postToPreview, toggleSyncScroll } from './preview.ts';
import { openProjectSearch, tabSearch } from './project-search.ts';
import { exportHtml, saveFile, saveFileAs } from './save-files.ts';
import { datasetOf } from './schemas/page.ts';
import { formatKeys, keyMatches } from './shortcuts.ts';
import { closeSlash, insertSnippet, slashItems } from './slash.ts';
import { IS_TAURI, appState, bodyEl, cmdBg, cmdIn, cmdList, docBody, docButton, docPop, dropEl, errorText, previewFrame, restoreFocus, setViewMode, showToast, sideList, toggleReadingView, trapTab } from './state.ts';
import { loadPreset, newDocument, openByPath } from './workspace.ts';

type StudioCommand = {
  readonly id: string;
  readonly group: string;
  readonly keys?: readonly string[];
  readonly keywords?: string;
  readonly menu?: boolean;
  readonly palette?: boolean;
  readonly when?: () => boolean;
  readonly keyWhen?: () => boolean;
  readonly unavailable?: string;
  readonly run: () => unknown;
};
type PaletteItem = { readonly label: string; readonly group: string; readonly kbd: string; readonly kw?: string; readonly run: () => unknown };

const PALETTE_ITEMS_SHOWN_UNFILTERED = 18;

const HOST = {
  desktop: (): boolean => IS_TAURI,
  folders: (): boolean => IS_TAURI || appState.isStudioServer,
};

const inTextField = (): boolean => document.activeElement?.tagName === 'INPUT';
const undoKeysApply = (): boolean => !cmdBg.classList.contains('open') && !inTextField();
const editorHasFocus = (): boolean => document.activeElement === editor;

function printPreview(): void {
  closeMenus();
  previewFrame.contentWindow?.focus();
  const askedCrossOriginPreviewToPrintItself = postToPreview({ type: 'print' });
  if (!askedCrossOriginPreviewToPrintItself) showToast(uiText('toast.previewNotReady'));
}

function toggleDoctor(): void {
  const open = docPop.classList.toggle('open');
  docButton.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) docBody.querySelector('button')?.focus();
}

async function startANewDocument(): Promise<void> {
  closeMenus();
  if (await newDocument()) editor.focus();
}

const COMMANDS: readonly StudioCommand[] = [
  { id: 'edit-find', group: 'find', keys: ['mod+f'], menu: true, run: () => openFind(false) },
  { id: 'edit-replace', group: 'find', keys: ['mod+alt+f'], menu: true, run: () => openFind(true) },
  { id: 'edit-find-project', group: 'find', keys: ['mod+shift+f'], menu: true, when: HOST.desktop, unavailable: 'unavailable.projectSearch', run: openProjectSearch },
  { id: 'edit-undo', group: 'edit', keys: ['mod+z'], menu: true, keyWhen: undoKeysApply, run: () => (inTextField() ? document.execCommand('undo') : doUndo()) },
  { id: 'edit-redo', group: 'edit', keys: ['mod+shift+z', 'mod+y'], menu: true, keyWhen: undoKeysApply, run: () => (inTextField() ? document.execCommand('redo') : doRedo()) },
  { id: 'file-save', group: 'file', keys: ['mod+s'], keywords: 'markdown', menu: true, run: () => saveFile() },
  { id: 'file-save-as', group: 'file', keys: ['mod+shift+s'], menu: true, run: saveFileAs },
  { id: 'file-open', group: 'file', keys: ['mod+o'], menu: true, run: openFile },
  { id: 'file-open-folder', group: 'file', keys: ['mod+shift+o'], menu: true, when: HOST.folders, unavailable: 'unavailable.folders', run: openFolder },
  { id: 'file-new', group: 'file', keys: ['mod+n'], menu: true, run: startANewDocument },
  { id: 'file-export-html', group: 'export', keys: ['mod+shift+e'], menu: true, run: exportHtml },
  { id: 'file-export-pdf', group: 'export', keys: ['mod+p'], menu: true, run: printPreview },
  { id: 'view-zoom-in', group: 'view', keys: ['mod+=', 'mod++'], menu: true, run: () => setEditorZoom(1.5) },
  { id: 'view-zoom-out', group: 'view', keys: ['mod+-'], menu: true, run: () => setEditorZoom(-1.5) },
  { id: 'view-zoom-reset', group: 'view', keys: ['mod+0'], menu: true, run: () => setEditorZoom(0) },
  { id: 'view-sync-scroll', group: 'view', menu: true, run: toggleSyncScroll },
  { id: 'view-mode-split', group: 'view', keys: ['mod+1'], menu: true, run: () => setViewMode('split') },
  { id: 'view-mode-edit', group: 'view', keys: ['mod+2'], menu: true, run: () => setViewMode('edit') },
  { id: 'view-mode-preview', group: 'view', keys: ['mod+3'], menu: true, run: () => setViewMode('preview') },
  { id: 'view-mode-toggle', group: 'view', keys: ['mod+e'], menu: true, run: toggleReadingView },
  { id: 'view-sidebar', group: 'view', keys: ['mod+\\'], menu: true, run: () => bodyEl.classList.toggle('no-side') },
  { id: 'view-doctor', group: 'view', keys: ['mod+shift+m'], menu: true, run: toggleDoctor },
  { id: 'view-cmd', group: 'view', keys: ['mod+k'], menu: true, palette: false, run: () => (cmdBg.classList.contains('open') ? closeCmd() : openCmd()) },
  { id: 'format-bold', group: 'format', keys: ['mod+b'], keyWhen: editorHasFocus, run: () => insertSnippet('bold') },
  { id: 'format-mark', group: 'format', keys: ['mod+shift+h'], keyWhen: editorHasFocus, run: () => insertSnippet('mark') },
  { id: 'help-welcome', group: 'template', menu: true, run: () => loadPreset('guide', uiText('toast.template.guide')) },
  { id: 'template-en', group: 'template', run: () => loadPreset('guide', uiText('toast.template.en'), I18N_BASE_LANGUAGE) },
  { id: 'help-runbook', group: 'template', menu: true, run: () => loadPreset('runbook', uiText('toast.template.runbook')) },
  { id: 'template-notice', group: 'template', menu: true, run: () => loadPreset('notice') },
  { id: 'template-howto', group: 'template', menu: true, run: () => loadPreset('howto') },
];
const COMMAND_BY_ID = new Map(COMMANDS.map(command => [command.id, command]));

const commandAvailable = (command: StudioCommand | undefined): boolean => Boolean(command) && (!command?.when || command.when());
const commandLabel = (command: StudioCommand): string => uiText(`command.${command.id}`);

function refuseUnavailableCommand(command: StudioCommand): Promise<void> {
  if (command.unavailable) showToast(uiText(command.unavailable));
  return Promise.resolve();
}

function runCommand(id: string): Promise<unknown> | undefined {
  const command = COMMAND_BY_ID.get(id);
  if (!command) return undefined;
  if (!commandAvailable(command)) return refuseUnavailableCommand(command);
  const showFailureThatEscapedTheCommand = (error: unknown): void => showToast(uiText('toast.commandFailed', { command: commandLabel(command), error: errorText(error) }));
  try {
    return Promise.resolve(command.run()).catch(showFailureThatEscapedTheCommand);
  } catch (error) {
    showFailureThatEscapedTheCommand(error);
    return Promise.resolve();
  }
}

const commandForKey = (event: KeyboardEvent): StudioCommand | null => COMMANDS.find(command => command.keys?.some(key => keyMatches(key, event))) ?? null;

function paletteCommands(): PaletteItem[] {
  return COMMANDS
    .filter(command => command.palette !== false && commandAvailable(command))
    .map(command => ({ label: commandLabel(command), group: uiText(`group.${command.group}`), kbd: formatKeys(command.keys?.[0]), kw: `${command.id} ${command.keywords ?? ''}`, run: () => runCommand(command.id) }));
}

function commandOfElement(element: Element): StudioCommand | undefined {
  const id = datasetOf(element)?.['cmd'];
  return typeof id === 'string' ? COMMAND_BY_ID.get(id) : undefined;
}

function explainBrowserTakesDroppedFilesButNotFolders(): void {
  const dropMessage = dropEl.querySelector('span');
  if (dropMessage) showUiText(dropMessage, 'drop.titleFiles');
  const empty = sideList.querySelector('.st-side-empty');
  if (empty instanceof HTMLElement && !appState.isStudioServer) showUiText(empty, 'sidebar.browserHint');
}

function refreshCommandUi(): void {
  document.querySelectorAll('[data-cmd]').forEach(element => {
    if (element instanceof HTMLElement) element.hidden = !commandAvailable(commandOfElement(element));
  });
  tabSearch.hidden = !commandAvailable(COMMAND_BY_ID.get('edit-find-project'));
  if (!IS_TAURI) explainBrowserTakesDroppedFilesButNotFolders();
}

function runCommandOfElement(element: Element): void {
  closeMenus();
  const command = commandOfElement(element);
  if (command) runCommand(command.id);
}

let cmdItems: PaletteItem[] = [];
let cmdIndex = 0;
let cmdReturnFocus: Element | null = null;

function buildCmdItems(): PaletteItem[] {
  return [
    ...paletteCommands(),
    ...slashItems().map(item => ({ label: uiText('palette.insertBlock', { name: item.name }), group: item.sub, kbd: '', kw: item.kw, run: () => insertSnippet(item.key) })),
    ...appState.workspaceFiles.map(file => ({ label: uiText('palette.openFile', { name: file.name }), group: uiText('sidebar.title'), kbd: '', run: () => openByPath(file.path, file.name) })),
  ];
}

const paletteItemMatches = (item: PaletteItem, query: string): boolean => (item.label + ' ' + item.group + ' ' + (item.kw || '')).toLowerCase().includes(query);
const paletteItemHtml = (item: PaletteItem, index: number): Markup => html`<button type="button" class="st-cmd-item${index === cmdIndex ? ' active' : ''}" data-cmd-i="${index}"><span>${item.label}</span><span class="st-cmd-meta"><span>${item.group}</span>${item.kbd ? html`<span class="st-kbd">${item.kbd}</span>` : ''}</span></button>`;

function runPaletteItemAt(index: number): void {
  const item = cmdItems[index];
  closeCmd();
  item?.run();
}

function renderCmdList(): void {
  const query = (cmdIn.value || '').trim().toLowerCase();
  const all = buildCmdItems();
  cmdItems = query ? all.filter(item => paletteItemMatches(item, query)) : all.slice(0, PALETTE_ITEMS_SHOWN_UNFILTERED);
  cmdIndex = Math.max(0, Math.min(cmdIndex, cmdItems.length - 1));
  if (!cmdItems.length) {
    cmdList.innerHTML = unwrapMarkup(html`<div class="st-side-empty">${uiText('palette.noMatch')}</div>`);
    return;
  }
  cmdList.innerHTML = unwrapMarkup(html`${cmdItems.map(paletteItemHtml)}`);
  cmdList.querySelectorAll('[data-cmd-i]').forEach(button => button.addEventListener('click', () => runPaletteItemAt(Number(datasetOf(button)?.['cmdI']))));
}

function openCmd(): void {
  cmdReturnFocus = document.activeElement;
  closeMenus();
  closeSlash();
  cmdBg.classList.add('open');
  cmdIn.value = '';
  cmdIndex = 0;
  renderCmdList();
  cmdIn.focus();
}

function closeCmd(): void {
  cmdBg.classList.remove('open');
  restoreFocus(cmdReturnFocus, editor);
  cmdReturnFocus = null;
}

function moveInPalette(step: number): void {
  const count = Math.max(1, cmdItems.length);
  cmdIndex = (cmdIndex + step + count) % count;
  renderCmdList();
}

const PALETTE_KEY_ACTIONS = new Map<string, () => void>([
  ['ArrowDown', () => moveInPalette(1)],
  ['ArrowUp', () => moveInPalette(-1)],
  ['Enter', () => runPaletteItemAt(cmdIndex)],
  ['Escape', () => closeCmd()],
]);

function actOnPaletteKey(event: KeyboardEvent): void {
  const action = PALETTE_KEY_ACTIONS.get(event.key);
  if (!action) return;
  event.preventDefault();
  action();
}

function trapTabInThePalette(event: KeyboardEvent): void {
  const dialog = cmdBg.querySelector('[role=dialog]');
  if (dialog) trapTab(event, dialog);
}

document.querySelectorAll('[data-cmd]').forEach(element => element.addEventListener('click', () => runCommandOfElement(element)));
cmdBg.addEventListener('keydown', trapTabInThePalette);
cmdBg.addEventListener('click', event => {
  if (event.target === cmdBg) closeCmd();
});
cmdIn.addEventListener('input', () => {
  cmdIndex = 0;
  renderCmdList();
});
cmdIn.addEventListener('keydown', actOnPaletteKey);

export { type StudioCommand, COMMANDS, COMMAND_BY_ID, buildCmdItems, closeCmd, commandAvailable, commandForKey, commandLabel, openCmd, paletteCommands, refreshCommandUi, renderCmdList, runCommand };

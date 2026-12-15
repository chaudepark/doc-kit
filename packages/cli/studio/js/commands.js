const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');

const HOST = {
  desktop: () => IS_TAURI,
  folders: () => IS_TAURI || appState.isStudioServer,
};

const inTextField = () => {
  const a = document.activeElement;
  return Boolean(a && a.tagName === 'INPUT');
};
const undoKeysApply = () => !cmdBg.classList.contains('open') && !inTextField();

function printPreview() {
  closeMenus();
  previewFrame.contentWindow?.focus();
  const askedCrossOriginPreviewToPrintItself = postToPreview({ type: 'print' });
  if (!askedCrossOriginPreviewToPrintItself) showToast(uiText('toast.previewNotReady'));
}

function toggleDoctor() {
  const o = docPop.classList.toggle('open');
  docButton.setAttribute('aria-expanded', o ? 'true' : 'false');
  if (o) docBody.querySelector('button')?.focus();
}

const COMMANDS = [
  { id: 'edit-find', group: 'find', keys: ['mod+f'], menu: true, run: () => openFind(false) },
  { id: 'edit-replace', group: 'find', keys: ['mod+alt+f'], menu: true, run: () => openFind(true) },
  { id: 'edit-find-project', group: 'find', keys: ['mod+shift+f'], menu: true, when: HOST.desktop, unavailable: 'unavailable.projectSearch', run: openProjectSearch },
  { id: 'edit-undo', group: 'edit', keys: ['mod+z'], menu: true, keyWhen: undoKeysApply, run: () => (inTextField() ? document.execCommand('undo') : doUndo()) },
  { id: 'edit-redo', group: 'edit', keys: ['mod+shift+z', 'mod+y'], menu: true, keyWhen: undoKeysApply, run: () => (inTextField() ? document.execCommand('redo') : doRedo()) },
  { id: 'file-save', group: 'file', keys: ['mod+s'], menu: true, run: () => saveFile() },
  { id: 'file-save-as', group: 'file', keys: ['mod+shift+s'], menu: true, run: saveFileAs },
  { id: 'file-open', group: 'file', keys: ['mod+o'], menu: true, run: openFile },
  { id: 'file-open-folder', group: 'file', keys: ['mod+shift+o'], menu: true, when: HOST.folders, unavailable: 'unavailable.folders', run: openFolder },
  { id: 'file-new', group: 'file', keys: ['mod+n'], menu: true, run: async () => { closeMenus(); if (await newDocument()) editor.focus(); } },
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
  { id: 'format-bold', group: 'format', keys: ['mod+b'], keyWhen: () => document.activeElement === editor, run: () => insertSnippet('bold') },
  { id: 'format-mark', group: 'format', keys: ['mod+shift+h'], keyWhen: () => document.activeElement === editor, run: () => insertSnippet('mark') },
  { id: 'help-welcome', group: 'template', menu: true, run: () => loadPreset('guide', uiText('toast.template.guide')) },
  { id: 'template-en', group: 'template', run: () => loadPreset('guide', uiText('toast.template.en'), I18N_BASE_LANGUAGE) },
  { id: 'help-runbook', group: 'template', menu: true, run: () => loadPreset('runbook', uiText('toast.template.runbook')) },
];
const COMMAND_BY_ID = new Map(COMMANDS.map(c => [c.id, c]));

const commandAvailable = c => Boolean(c) && (!c.when || c.when());
const commandLabel = c => uiText(`command.${c.id}`);

function runCommand(id) {
  const c = COMMAND_BY_ID.get(id);
  if (!c) return;
  if (!commandAvailable(c)) {
    if (c.unavailable) showToast(uiText(c.unavailable));
    return Promise.resolve();
  }
  const showFailureThatEscapedTheCommand = e => showToast(uiText('toast.commandFailed', { command: commandLabel(c), error: errorText(e) }));
  try {
    return Promise.resolve(c.run()).catch(showFailureThatEscapedTheCommand);
  } catch (e) {
    showFailureThatEscapedTheCommand(e);
    return Promise.resolve();
  }
}

function modifiersAndKeyOfShortcut(spec) {
  const modifiers = spec.split('+');
  let key = modifiers.pop();
  if (key === '' && spec.endsWith('++')) { modifiers.pop(); key = '+'; }
  return { modifiers, key };
}

function formatKeys(spec) {
  if (!spec) return '';
  const { modifiers, key } = modifiersAndKeyOfShortcut(spec);
  const label = key.length === 1 ? key.toUpperCase() : key;
  if (IS_MAC) return macShortcutLabel(modifiers, label);
  return ctrlShortcutLabel(modifiers, label);
}

function macShortcutLabel(modifiers, label) {
  const has = m => modifiers.includes(m);
  return (has('alt') ? '⌥' : '') + (has('shift') ? '⇧' : '') + (has('mod') ? '⌘' : '') + label;
}

function ctrlShortcutLabel(modifiers, label) {
  const has = m => modifiers.includes(m);
  return [has('mod') && 'Ctrl', has('alt') && 'Alt', has('shift') && 'Shift', label].filter(Boolean).join('+');
}

function keyMatches(spec, e) {
  const { modifiers, key } = modifiersAndKeyOfShortcut(spec);
  if (Boolean(e.metaKey || e.ctrlKey) !== modifiers.includes('mod')) return false;
  if (Boolean(e.altKey) !== modifiers.includes('alt')) return false;
  if (/^[a-z]$/.test(key)) return letterKeyMatches(key, modifiers, e);
  return digitOrSymbolKeyMatchesTypedCharacterShiftIncluded(key, e);
}

function letterKeyMatches(key, modifiers, e) {
  if (Boolean(e.shiftKey) !== modifiers.includes('shift')) return false;
  const typedLetter = (e.key || '').toLowerCase();
  if (/^[a-z]$/.test(typedLetter)) return typedLetter === key;
  return physicalLetterKeyMatchesWhenOptionChangedTheTypedCharacter(key, e);
}

function physicalLetterKeyMatchesWhenOptionChangedTheTypedCharacter(key, e) {
  return e.code === 'Key' + key.toUpperCase();
}

function digitOrSymbolKeyMatchesTypedCharacterShiftIncluded(key, e) {
  return e.key === key;
}

function commandForKey(e) {
  for (const c of COMMANDS) {
    if (c.keys && c.keys.some(k => keyMatches(k, e))) return c;
  }
  return null;
}

function paletteCommands() {
  return COMMANDS
    .filter(c => c.palette !== false && commandAvailable(c))
    .map(c => ({ label: commandLabel(c), group: uiText(`group.${c.group}`), kbd: formatKeys(c.keys && c.keys[0]), run: () => runCommand(c.id) }));
}

function refreshCommandUi() {
  document.querySelectorAll('[data-cmd]').forEach(el => {
    el.hidden = !commandAvailable(COMMAND_BY_ID.get(el.dataset.cmd));
  });
  const tab = document.getElementById('tab-search');
  if (tab) tab.hidden = !commandAvailable(COMMAND_BY_ID.get('edit-find-project'));
  if (!IS_TAURI) explainBrowserTakesDroppedFilesButNotFolders();
}

function explainBrowserTakesDroppedFilesButNotFolders() {
  const dropMsg = document.querySelector('#drop-overlay span');
  if (dropMsg) showUiText(dropMsg, 'drop.titleFiles');
  const empty = document.querySelector('#side-list .st-side-empty');
  if (empty && !appState.isStudioServer) showUiText(empty, 'sidebar.browserHint');
}

document.querySelectorAll('[data-cmd]').forEach(el => el.addEventListener('click', () => {
  closeMenus();
  runCommand(el.dataset.cmd);
}));

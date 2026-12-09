let renderTimer = 0;
ed.addEventListener('input', () => {
  pushHistory(false);
  markDirty(true);
  checkSlashTrigger();
  updateCursorStats();
  clearTimeout(renderTimer);
  renderTimer = setTimeout(render, 55);
});
ed.addEventListener('keyup', updateCursorStats);
ed.addEventListener('click', () => { updateCursorStats(); checkSlashTrigger(); });

let edTabLeaves = false;
ed.addEventListener('keydown', e => {
  if (isImeComposing(e)) return;
  const tabLeavesEditorAfterEscape = edTabLeaves;
  edTabLeaves = false;
  if (slashMenu.classList.contains('open') && handledKeyInOpenSlashMenu(e)) return;
  if (e.key === 'Escape') { edTabLeaves = true; return; }
  if (e.key === 'Tab') { indentOrOutdentWithTabUnlessLeavingEditor(e, tabLeavesEditorAfterEscape); return; }
  if (isPlainEnterWithCollapsedSelection(e)) continueOrEndMarkdownListOnEnter(e);
});

const OPEN_SLASH_MENU_KEY_ACTIONS = new Map([
  ['ArrowDown', () => { slashIdx = (slashIdx + 1) % slashFiltered.length; rerenderSlashMenuForTypedQuery(); }],
  ['ArrowUp', () => { slashIdx = (slashIdx - 1 + slashFiltered.length) % slashFiltered.length; rerenderSlashMenuForTypedQuery(); }],
  ['Enter', () => insertSnippet(slashFiltered[slashIdx].key, true)],
  ['Tab', () => insertSnippet(slashFiltered[slashIdx].key, true)],
  ['Escape', () => closeSlash()],
]);

function handledKeyInOpenSlashMenu(e) {
  const action = OPEN_SLASH_MENU_KEY_ACTIONS.get(e.key);
  if (!action) return false;
  e.preventDefault();
  action();
  return true;
}

function rerenderSlashMenuForTypedQuery() {
  renderSlash(ed.value.slice(slashStart + 1, ed.selectionStart));
}

function indentOrOutdentWithTabUnlessLeavingEditor(e, tabLeavesEditorAfterEscape) {
  if (tabLeavesEditorAfterEscape) return;
  e.preventDefault();
  pushHistory(true);
  replaceSelectedLinesForTab(e.shiftKey, ed.selectionStart, ed.selectionEnd);
  pushHistory(true);
  markDirty(true);
  render();
}

function replaceSelectedLinesForTab(outdent, s, end) {
  const ls = ed.value.lastIndexOf('\n', s - 1) + 1;
  if (outdent) { ed.setRangeText(ed.value.slice(ls, end).replace(/^  /gm, ''), ls, end, 'select'); return; }
  if (s !== end && ed.value.slice(s, end).includes('\n')) { ed.setRangeText(ed.value.slice(ls, end).replace(/^/gm, '  '), ls, end, 'select'); return; }
  ed.setRangeText('  ', s, end, 'end');
}

function isPlainEnterWithCollapsedSelection(e) {
  return e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.shiftKey && ed.selectionStart === ed.selectionEnd;
}

function continueOrEndMarkdownListOnEnter(e) {
  const pos = ed.selectionStart, ls = ed.value.lastIndexOf('\n', pos - 1) + 1, line = ed.value.slice(ls, pos);
  const edit = markdownListEditOnEnter(line, ls, pos);
  if (!edit) return;
  e.preventDefault();
  pushHistory(true);
  ed.setRangeText(edit.text, edit.from, pos, 'end');
  pushHistory(true);
  markDirty(true);
  render();
}

function markdownListEditOnEnter(line, lineStart, pos) {
  if (/^(\s*)(?:[-*+]\s+\[[ xX]\]|[-*+]|\d+[.)])\s*$/.test(line)) return { text: '', from: lineStart };
  const chk = line.match(/^(\s*[-*+]\s+)\[[ xX]\]\s+/);
  if (chk) return { text: '\n' + chk[1] + '[ ] ', from: pos };
  const ul = line.match(/^(\s*[-*+]\s+)/);
  if (ul) return { text: '\n' + ul[1], from: pos };
  const ol = line.match(/^(\s*)(\d+)([.)]\s+)/);
  if (ol) return { text: `\n${ol[1]}${Number(ol[2]) + 1}${ol[3]}`, from: pos };
  return null;
}

document.getElementById('cf-cancel').addEventListener('click', closeConfluenceImport);
document.getElementById('cf-apply').addEventListener('click', () => { closeConfluenceImport(); applyEditorValue(fromConfluence(cfIn.value), 'Confluence から取り込みました'); });
cfMod.addEventListener('keydown', e => trapTab(e, cfMod.querySelector('[role=dialog]')));
document.getElementById('copy-close').addEventListener('click', closeCopyByHand);
copyMod.addEventListener('keydown', e => trapTab(e, copyMod.querySelector('[role=dialog]')));
document.getElementById('link-cancel').addEventListener('click', closeLinkConfirm);
document.getElementById('link-open').addEventListener('click', confirmLinkOpen);
linkMod.addEventListener('keydown', e => trapTab(e, linkMod.querySelector('[role=alertdialog]')));
copyOut.addEventListener('copy', () => { showToast('Confluence Storage Format をコピーしました ✓'); setTimeout(closeCopyByHand, 0); });
document.getElementById('file-in').addEventListener('change', async e => {
  const f = e.target.files?.[0];
  if (!f) return;
  try { await loadIncomingText(f.name, await f.text()); } catch (err) { showToast('開けませんでした: ' + errorText(err)); }
  e.target.value = '';
});

function noteIgnoredPaths(n) {
  if (n > 0) showToast(`ほかの ${n} 件は開いていません（一度に開けるのは 1 つです）`);
}

window.__dkNative = {
  drag(on) { dropEl.classList.toggle('open', Boolean(on)); },
  notice(message) { showToast(String(message)); },
  async openFolder(payload, opts = {}) {
    if (await applyOpenedFolder(payload, opts)) noteIgnoredPaths(opts.ignored);
  },
  async openFile(payload, opts = {}) {
    if (!payload) return;
    if (isConfluenceFilePayload(payload)) { await openConfluenceFilePayload(payload, opts); return; }
    await openMarkdownFilePayload(payload, opts);
  },
  action(id) {
    runCommand(id);
  },
};

function isConfluenceFilePayload(payload) {
  return /\.(html|htm|xml)$/i.test(payload.name) || (payload.content || '').includes('<ac:structured-macro');
}

async function openConfluenceFilePayload(payload, opts) {
  if (!(await loadIncomingText(payload.name, payload.content, null, opts))) return;
  noteIgnoredPaths(opts.ignored);
}

async function openMarkdownFilePayload(payload, opts) {
  if (!opts.skipConfirm && !(await confirmDiscardUnsaved('discard'))) return;
  setDocument({
    name: payload.name,
    path: payload.path,
    handle: null,
    text: payload.content,
    dirty: false,
    toast: payload.name + ' を開きました',
  });
  noteIgnoredPaths(opts.ignored);
}

function wireBrowserFileDropAndUnsavedChangesWarning() {
  if (IS_TAURI) return;
  let dragN = 0;
  window.addEventListener('dragenter', e => { e.preventDefault(); dragN++; dropEl.classList.add('open'); });
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('dragleave', () => { dragN = Math.max(0, dragN - 1); if (!dragN) dropEl.classList.remove('open'); });
  window.addEventListener('drop', async e => {
    e.preventDefault(); dragN = 0; dropEl.classList.remove('open');
    if (droppedAFolder(e)) {
      showToast('フォルダはここでは開けません。.md ファイルをドロップするか、デスクトップ版で開いてください');
      return;
    }
    const f = e.dataTransfer?.files?.[0];
    if (!f) return;
    try { await loadIncomingText(f.name, await f.text()); } catch (err) { showToast('開けませんでした: ' + errorText(err)); }
  });
  window.addEventListener('beforeunload', e => {
    if (!appState.isDirty) return;
    e.preventDefault();
    e.returnValue = '';
  });
}
wireBrowserFileDropAndUnsavedChangesWarning();

function droppedAFolder(e) {
  const entry = e.dataTransfer?.items?.[0]?.webkitGetAsEntry?.();
  return Boolean(entry && entry.isDirectory);
}

document.addEventListener('keydown', e => {
  if (isImeComposing(e)) return;
  if (e.key === 'Escape') { closeEverythingOpenOnEscape(); return; }
  const cmd = commandForKey(e);
  if (!cmd || nativeMenuRunsThisShortcut(cmd, e)) return;
  if (shortcutIsSwitchedOffHere(cmd)) return;
  e.preventDefault();
  runCommand(cmd.id);
});

function closeEverythingOpenOnEscape() {
  closeMenus(); closeSlash();
  if (findBar.classList.contains('open')) closeFind();
  docPop.classList.remove('open');
  if (cfMod.classList.contains('open')) closeConfluenceImport();
  if (copyMod.classList.contains('open')) closeCopyByHand();
  if (linkMod.classList.contains('open')) closeLinkConfirm();
  if (cmdBg.classList.contains('open')) closeCmd();
}

function nativeMenuRunsThisShortcut(cmd, e) {
  return Boolean(IS_TAURI && cmd.menu && keyMatches(cmd.keys[0], e));
}

function shortcutIsSwitchedOffHere(cmd) {
  return Boolean(cmd.keyWhen) && !cmd.keyWhen();
}

refreshCommandUi();

async function startStudio() {
  if (IS_TAURI) { await startDesktopStudio(); return; }
  if (servedByStudioServer() && (await openedStudioServerWorkspaceDocument())) return;
  setDocument({ name: 'untitled.md', path: null, handle: null, text: savedBrowserDraft() || PRESETS.ja, dirty: false });
}

async function startDesktopStudio() {
  envBadge.textContent = 'Desktop';
  const offlineBadge = document.getElementById('stat-sec');
  if (offlineBadge) offlineBadge.hidden = false;
  forgetDraftAndFolderLeftInDesktopWebViewStorage();
  if (await openedDesktopLaunchTarget()) return;
  setDocument({ name: 'untitled.md', path: null, handle: null, text: PRESETS.ja, dirty: false });
}

async function openedDesktopLaunchTarget() {
  try {
    const init = await tauriInvoke('get_initial_target');
    if (init && init.kind === 'folder') { await openDesktopLaunchFolder(init); return true; }
    if (init && init.kind === 'file') { await window.__dkNative.openFile(init, { ignored: init.ignored }); return true; }
  } catch (e) { showToast('開けませんでした: ' + errorText(e)); }
  return false;
}

async function openDesktopLaunchFolder(init) {
  if (await applyOpenedFolder(init)) noteIgnoredPaths(init.ignored);
}

function forgetDraftAndFolderLeftInDesktopWebViewStorage() {
  try { localStorage.removeItem('dk-studio-draft'); localStorage.removeItem('dk-last-folder'); } catch (_) {}
}

function servedByStudioServer() {
  return Boolean(location.protocol.startsWith('http') && STUDIO_TOKEN);
}

async function openedStudioServerWorkspaceDocument() {
  try {
    const r = await fetch('/__api/files', { headers: studioApiHeaders() });
    if (!r.ok) return false;
    const d = await r.json();
    appState.isStudioServer = true;
    refreshCommandUi();
    envBadge.textContent = 'Local';
    bodyEl.classList.remove('no-side');
    renderSidebar(d.files, d.root);
    if (!d.active) return false;
    await openByPath(d.active.path, d.active.name);
    return true;
  } catch (_) {
    return false;
  }
}

function savedBrowserDraft() {
  try { return localStorage.getItem('dk-studio-draft') || ''; } catch (_) { return ''; }
}

startStudio().then(
  () => { document.documentElement.dataset.studioReady = '1'; },
  err => { document.documentElement.dataset.studioReady = 'error'; console.error(err); },
);

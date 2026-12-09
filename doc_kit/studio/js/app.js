// Main Studio event wiring, smart Markdown editing, native Tauri bridge, and startup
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

// Tab indents; Esc then Tab leaves the editor (no keyboard trap, WCAG 2.1.2)
let edTabLeaves = false;
ed.addEventListener('keydown', e => {
  if (isImeComposing(e)) return;
  const leave = edTabLeaves;
  edTabLeaves = false;
  if (slashMenu.classList.contains('open')) {
    if (e.key === 'ArrowDown') { e.preventDefault(); slashIdx = (slashIdx + 1) % slashFiltered.length; renderSlash(ed.value.slice(slashStart + 1, ed.selectionStart)); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); slashIdx = (slashIdx - 1 + slashFiltered.length) % slashFiltered.length; renderSlash(ed.value.slice(slashStart + 1, ed.selectionStart)); return; }
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); insertSnippet(slashFiltered[slashIdx].key, true); return; }
    if (e.key === 'Escape') { e.preventDefault(); closeSlash(); return; }
  }
  if (e.key === 'Escape') { edTabLeaves = true; return; }
  if (e.key === 'Tab' && leave) return;
  if (e.key === 'Tab') {
    e.preventDefault();
    pushHistory(true);
    const s = ed.selectionStart, end = ed.selectionEnd;
    if (e.shiftKey) {
      const ls = ed.value.lastIndexOf('\n', s - 1) + 1;
      ed.setRangeText(ed.value.slice(ls, end).replace(/^  /gm, ''), ls, end, 'select');
    } else if (s !== end && ed.value.slice(s, end).includes('\n')) {
      const ls = ed.value.lastIndexOf('\n', s - 1) + 1;
      ed.setRangeText(ed.value.slice(ls, end).replace(/^/gm, '  '), ls, end, 'select');
    } else {
      ed.setRangeText('  ', s, end, 'end');
    }
    pushHistory(true);
    markDirty(true);
    render();
    return;
  }
  if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.shiftKey && ed.selectionStart === ed.selectionEnd) {
    const pos = ed.selectionStart, ls = ed.value.lastIndexOf('\n', pos - 1) + 1, line = ed.value.slice(ls, pos);
    if (/^(\s*)(?:[-*+]\s+\[[ xX]\]|[-*+]|\d+[.)])\s*$/.test(line)) {
      e.preventDefault(); pushHistory(true); ed.setRangeText('', ls, pos, 'end'); pushHistory(true); markDirty(true); render(); return;
    }
    const chk = line.match(/^(\s*[-*+]\s+)\[[ xX]\]\s+/);
    if (chk) { e.preventDefault(); pushHistory(true); ed.setRangeText('\n' + chk[1] + '[ ] ', pos, pos, 'end'); pushHistory(true); markDirty(true); render(); return; }
    const ul = line.match(/^(\s*[-*+]\s+)/);
    if (ul) { e.preventDefault(); pushHistory(true); ed.setRangeText('\n' + ul[1], pos, pos, 'end'); pushHistory(true); markDirty(true); render(); return; }
    const ol = line.match(/^(\s*)(\d+)([.)]\s+)/);
    if (ol) { e.preventDefault(); pushHistory(true); ed.setRangeText(`\n${ol[1]}${Number(ol[2]) + 1}${ol[3]}`, pos, pos, 'end'); pushHistory(true); markDirty(true); render(); return; }
  }
});

// Buttons with data-cmd are bound in commands.js; these are the dialog-local ones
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

// The OS can hand over several paths at once (drop, Finder "Open With"); Studio opens the first
function noteIgnoredPaths(n) {
  if (n > 0) showToast(`ほかの ${n} 件は開いていません（一度に開けるのは 1 つです）`);
}

// Native OS Bridge (Tauri DragDrop + OS Menu Bar)
window.__dkNative = {
  drag(on) { dropEl.classList.toggle('open', Boolean(on)); },
  notice(message) { showToast(String(message)); },
  async openFolder(payload, opts = {}) {
    if (await applyOpenedFolder(payload, opts)) noteIgnoredPaths(opts.ignored);
  },
  async openFile(payload, opts = {}) {
    if (!payload) return;
    if (/\.(html|htm|xml)$/i.test(payload.name) || (payload.content || '').includes('<ac:structured-macro')) {
      if (!(await loadIncomingText(payload.name, payload.content, null, opts))) return;
    } else {
      if (!opts.skipConfirm && !(await confirmDiscardUnsaved('discard'))) return;
      setDocument({
        name: payload.name,
        path: payload.path,
        handle: null,
        text: payload.content,
        dirty: false,
        toast: payload.name + ' を開きました',
      });
    }
    noteIgnoredPaths(opts.ignored);
  },
  action(id) {
    // Native menu ids are command ids (see COMMANDS in commands.js)
    runCommand(id);
  },
};

if (!IS_TAURI) {
  let dragN = 0;
  window.addEventListener('dragenter', e => { e.preventDefault(); dragN++; dropEl.classList.add('open'); });
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('dragleave', () => { dragN = Math.max(0, dragN - 1); if (!dragN) dropEl.classList.remove('open'); });
  window.addEventListener('drop', async e => {
    e.preventDefault(); dragN = 0; dropEl.classList.remove('open');
    // The browser build reads dropped files only; a folder needs the desktop app
    const entry = e.dataTransfer?.items?.[0]?.webkitGetAsEntry?.();
    if (entry && entry.isDirectory) {
      showToast('フォルダはここでは開けません。.md ファイルをドロップするか、デスクトップ版で開いてください');
      return;
    }
    const f = e.dataTransfer?.files?.[0];
    if (!f) return;
    try { await loadIncomingText(f.name, await f.text()); } catch (err) { showToast('開けませんでした: ' + errorText(err)); }
  });
  window.addEventListener('beforeunload', e => {
    if (appState.isDirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

// Global keyboard shortcuts, generated from COMMANDS. In the desktop app a menu command's first
// key is its native accelerator (the menu runs it); its other keys (Ctrl+Y, Ctrl++) run here.
document.addEventListener('keydown', e => {
  if (isImeComposing(e)) return;
  if (e.key === 'Escape') {
    closeMenus(); closeSlash();
    if (findBar.classList.contains('open')) closeFind();
    docPop.classList.remove('open');
    if (cfMod.classList.contains('open')) closeConfluenceImport();
    if (copyMod.classList.contains('open')) closeCopyByHand();
    if (linkMod.classList.contains('open')) closeLinkConfirm();
    if (cmdBg.classList.contains('open')) closeCmd();
    return;
  }
  const cmd = commandForKey(e);
  if (!cmd || (IS_TAURI && cmd.menu && keyMatches(cmd.keys[0], e))) return;
  if (cmd.keyWhen && !cmd.keyWhen()) return;
  e.preventDefault();
  runCommand(cmd.id);
});

// Hide buttons for what this host cannot do (again once the Studio server answers)
refreshCommandUi();

// Startup runtime bootstrap
(async () => {
  if (IS_TAURI) {
    envBadge.textContent = 'Desktop';
    const secEl = document.getElementById('stat-sec');
    if (secEl) secEl.hidden = false;
    // Purge any legacy plaintext drafts or folder paths from desktop WebView storage
    try { localStorage.removeItem('dk-studio-draft'); localStorage.removeItem('dk-last-folder'); } catch (_) {}
    try {
      const init = await tauriInvoke('get_initial_target');
      if (init && init.kind === 'folder') { if (await applyOpenedFolder(init)) noteIgnoredPaths(init.ignored); return; }
      if (init && init.kind === 'file') { await window.__dkNative.openFile(init, { ignored: init.ignored }); return; }
    } catch (e) { showToast('開けませんでした: ' + errorText(e)); }
    setDocument({ name: 'untitled.md', path: null, handle: null, text: PRESETS.ja, dirty: false });
    return;
  }
  if (location.protocol.startsWith('http') && STUDIO_TOKEN) {
    try {
      const r = await fetch('/__api/files', { headers: studioApiHeaders() });
      if (r.ok) {
        const d = await r.json();
        appState.isStudioServer = true;
        refreshCommandUi();
        envBadge.textContent = 'Local';
        bodyEl.classList.remove('no-side');
        renderSidebar(d.files, d.root);
        if (d.active) { await openByPath(d.active.path, d.active.name); return; }
      }
    } catch (_) {}
  }
  let saved = '';
  try { saved = localStorage.getItem('dk-studio-draft') || ''; } catch (_) {}
  const initial = saved || PRESETS.ja;
  setDocument({ name: 'untitled.md', path: null, handle: null, text: initial, dirty: false });
})().then(
  () => { document.documentElement.dataset.studioReady = '1'; },
  err => { document.documentElement.dataset.studioReady = 'error'; console.error(err); },
);

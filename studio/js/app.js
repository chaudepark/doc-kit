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

ed.addEventListener('keydown', e => {
  if (isImeComposing(e)) return;
  if (slashMenu.classList.contains('open')) {
    if (e.key === 'ArrowDown') { e.preventDefault(); slashIdx = (slashIdx + 1) % slashFiltered.length; renderSlash(ed.value.slice(slashStart + 1, ed.selectionStart)); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); slashIdx = (slashIdx - 1 + slashFiltered.length) % slashFiltered.length; renderSlash(ed.value.slice(slashStart + 1, ed.selectionStart)); return; }
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); insertSnippet(slashFiltered[slashIdx].key, true); return; }
    if (e.key === 'Escape') { e.preventDefault(); closeSlash(); return; }
  }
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

// Button bindings
document.getElementById('btn-side').addEventListener('click', () => bodyEl.classList.toggle('no-side'));
fileLabel.addEventListener('click', openFile);
document.getElementById('btn-new').addEventListener('click', async () => { closeMenus(); if (await newDocument()) ed.focus(); });
document.getElementById('btn-open').addEventListener('click', openFile);
document.getElementById('btn-open-folder-menu').addEventListener('click', openFolder);
document.getElementById('btn-save').addEventListener('click', () => saveFile());
document.getElementById('btn-save-as').addEventListener('click', saveFileAs);
document.getElementById('btn-folder').addEventListener('click', openFolder);
document.getElementById('btn-dl').addEventListener('click', exportHtml);
document.getElementById('btn-pdf').addEventListener('click', () => { closeMenus(); pv.contentWindow?.focus(); pv.contentWindow?.print(); });
document.getElementById('btn-copy-cf').addEventListener('click', async () => { closeMenus(); await navigator.clipboard.writeText(toConfluence(ed.value)); showToast('Confluence Storage Format をコピーしました ✓'); });
document.querySelectorAll('[data-preset]').forEach(b => b.addEventListener('click', () => { closeMenus(); loadPreset(b.dataset.preset); }));
document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => setViewMode(b.dataset.view)));
docBtn.addEventListener('click', e => { e.stopPropagation(); const o = docPop.classList.toggle('open'); docBtn.setAttribute('aria-expanded', o ? 'true' : 'false'); });
document.getElementById('btn-import-cf').addEventListener('click', () => { closeMenus(); cfMod.classList.add('open'); cfIn.focus(); });
document.getElementById('cf-cancel').addEventListener('click', () => cfMod.classList.remove('open'));
document.getElementById('cf-apply').addEventListener('click', () => { cfMod.classList.remove('open'); applyEditorValue(fromConfluence(cfIn.value), 'Confluence から取り込みました'); });
document.getElementById('file-in').addEventListener('change', async e => { const f = e.target.files?.[0]; if (!f) return; await loadIncomingText(f.name, await f.text()); e.target.value = ''; });

// Native OS Bridge (Tauri DragDrop + OS Menu Bar)
window.__dkNative = {
  drag(on) { dropEl.classList.toggle('open', Boolean(on)); },
  openFolder(payload) { applyOpenedFolder(payload); },
  async openFile(payload, opts = {}) {
    if (!payload) return;
    if (/\.(html|htm|xml)$/i.test(payload.name) || (payload.content || '').includes('<ac:structured-macro')) {
      await loadIncomingText(payload.name, payload.content, null, opts);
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
  },
  action(id) {
    const inField = document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement === cfIn);
    switch (id) {
      case 'file-new': document.getElementById('btn-new').click(); break;
      case 'file-open': openFile(); break;
      case 'file-open-folder': openFolder(); break;
      case 'file-save': saveFile(); break;
      case 'file-save-as': saveFileAs(); break;
      case 'file-export-html': exportHtml(); break;
      case 'file-export-pdf': pv.contentWindow?.focus(); pv.contentWindow?.print(); break;
      case 'file-copy-confluence': document.getElementById('btn-copy-cf').click(); break;
      case 'file-import-confluence': document.getElementById('btn-import-cf').click(); break;
      case 'edit-undo': if (inField) document.execCommand('undo'); else doUndo(); break;
      case 'edit-redo': if (inField) document.execCommand('redo'); else doRedo(); break;
      case 'edit-find': openFind(false); break;
      case 'edit-replace': openFind(true); break;
      case 'edit-find-project': openProjectSearch(); break;
      case 'view-cmd': cmdBg.classList.contains('open') ? closeCmd() : openCmd(); break;
      case 'view-zoom-in': setEditorZoom(1.5); break;
      case 'view-zoom-out': setEditorZoom(-1.5); break;
      case 'view-zoom-reset': setEditorZoom(0); break;
      case 'view-sidebar': bodyEl.classList.toggle('no-side'); break;
      case 'view-mode-split': setViewMode('split'); break;
      case 'view-mode-edit': setViewMode('edit'); break;
      case 'view-mode-preview': setViewMode('preview'); break;
      case 'view-sync-scroll': toggleSyncScroll(); break;
      case 'view-doctor': docPop.classList.toggle('open'); break;
      case 'help-welcome': loadPreset('ja', 'ウェルカムガイドを開きました'); break;
      case 'help-runbook': loadPreset('runbook', 'Runbook 雛形を開きました'); break;
    }
  },
};

if (!IS_TAURI) {
  let dragN = 0;
  window.addEventListener('dragenter', e => { e.preventDefault(); dragN++; dropEl.classList.add('open'); });
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('dragleave', () => { dragN = Math.max(0, dragN - 1); if (!dragN) dropEl.classList.remove('open'); });
  window.addEventListener('drop', async e => {
    e.preventDefault(); dragN = 0; dropEl.classList.remove('open');
    const f = e.dataTransfer?.files?.[0];
    if (f) await loadIncomingText(f.name, await f.text());
  });
  window.addEventListener('beforeunload', e => {
    if (appState.isDirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

// Global keyboard shortcuts (non-Tauri fallback for menu-bound accelerators)
document.addEventListener('keydown', e => {
  if (isImeComposing(e)) return;
  const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
  if (mod && k === 'b' && document.activeElement === ed) { e.preventDefault(); insertSnippet('bold'); return; }
  if (mod && e.shiftKey && k === 'h' && document.activeElement === ed) { e.preventDefault(); insertSnippet('mark'); return; }
  if (e.key === 'Escape') {
    closeMenus(); closeSlash();
    if (findBar.classList.contains('open')) closeFind();
    docPop.classList.remove('open'); cfMod.classList.remove('open');
    if (cmdBg.classList.contains('open')) closeCmd();
    return;
  }
  if (IS_TAURI) return;
  if (mod && k === 'k') { e.preventDefault(); cmdBg.classList.contains('open') ? closeCmd() : openCmd(); }
  else if (mod && k === 'f' && e.shiftKey) { e.preventDefault(); openProjectSearch(); }
  else if (mod && k === 'f' && e.altKey) { e.preventDefault(); openFind(true); }
  else if (mod && k === 'f') { e.preventDefault(); openFind(false); }
  else if (mod && k === 'z' && !cmdBg.classList.contains('open') && !cfMod.classList.contains('open')) {
    if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
    e.preventDefault(); e.shiftKey ? doRedo() : doUndo();
  }
  else if (mod && k === 'y' && !cmdBg.classList.contains('open') && !cfMod.classList.contains('open')) {
    if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
    e.preventDefault(); doRedo();
  }
  else if (mod && k === 's' && e.shiftKey) { e.preventDefault(); saveFileAs(); }
  else if (mod && k === 's') { e.preventDefault(); saveFile(); }
  else if (mod && k === 'o' && e.shiftKey) { e.preventDefault(); openFolder(); }
  else if (mod && k === 'o') { e.preventDefault(); openFile(); }
  else if (mod && k === 'n') { e.preventDefault(); document.getElementById('btn-new').click(); }
  else if (mod && k === 'p') { e.preventDefault(); pv.contentWindow?.focus(); pv.contentWindow?.print(); }
  else if (mod && e.key === '\\') { e.preventDefault(); bodyEl.classList.toggle('no-side'); }
  else if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); setEditorZoom(1.5); }
  else if (mod && e.key === '-') { e.preventDefault(); setEditorZoom(-1.5); }
  else if (mod && e.key === '0') { e.preventDefault(); setEditorZoom(0); }
  else if (mod && e.key === '1') { e.preventDefault(); setViewMode('split'); }
  else if (mod && e.key === '2') { e.preventDefault(); setViewMode('edit'); }
  else if (mod && e.key === '3') { e.preventDefault(); setViewMode('preview'); }
});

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
      if (init && init.kind === 'folder') { await applyOpenedFolder(init); return; }
      if (init && init.kind === 'file') { window.__dkNative.openFile(init); return; }
    } catch (_) {}
    setDocument({ name: 'untitled.md', path: null, handle: null, text: PRESETS.ja, dirty: false });
    return;
  }
  if (location.protocol.startsWith('http') && STUDIO_TOKEN) {
    try {
      const r = await fetch('/__api/files', { headers: studioApiHeaders() });
      if (r.ok) {
        const d = await r.json();
        appState.isStudioServer = true;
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
})();

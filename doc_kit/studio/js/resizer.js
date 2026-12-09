// Draggable Workspace Sidebar resizer (#side-handle) and Split Pane resizer (#split-handle)
function initResizers() {
  try {
    const savedSide = localStorage.getItem('dk-side-w');
    if (savedSide) bodyEl.style.setProperty('--side-w', savedSide);
    const savedSplit = localStorage.getItem('dk-split-ratio');
    if (savedSplit) splitEl.style.setProperty('--split-ratio', savedSplit);
  } catch (_) {}

  let mode = null; // 'side' | 'split' | null

  function startDrag(which, handle, ev) {
    mode = which;
    handle.classList.add('dragging');
    bodyEl.classList.add('dragging');
    document.body.style.cursor = 'col-resize';
    ev.preventDefault();
  }

  sideHandle.addEventListener('mousedown', e => startDrag('side', sideHandle, e));
  splitHandle.addEventListener('mousedown', e => startDrag('split', splitHandle, e));

  window.addEventListener('mousemove', e => {
    if (!mode) return;
    if (mode === 'side') {
      const rect = bodyEl.getBoundingClientRect();
      const maxW = Math.min(460, Math.max(240, rect.width * 0.45));
      const px = Math.max(160, Math.min(maxW, Math.round(e.clientX - rect.left)));
      const val = px + 'px';
      bodyEl.style.setProperty('--side-w', val);
      try { localStorage.setItem('dk-side-w', val); } catch (_) {}
    } else if (mode === 'split') {
      const rect = splitEl.getBoundingClientRect();
      const pct = Math.max(22, Math.min(78, ((e.clientX - rect.left) / rect.width) * 100));
      const val = pct.toFixed(1) + '%';
      splitEl.style.setProperty('--split-ratio', val);
      try { localStorage.setItem('dk-split-ratio', val); } catch (_) {}
    }
  });

  window.addEventListener('mouseup', () => {
    if (!mode) return;
    mode = null;
    sideHandle.classList.remove('dragging');
    splitHandle.classList.remove('dragging');
    bodyEl.classList.remove('dragging');
    document.body.style.cursor = '';
  });

  sideHandle.addEventListener('dblclick', () => {
    bodyEl.style.setProperty('--side-w', '244px');
    try { localStorage.removeItem('dk-side-w'); } catch (_) {}
  });
  splitHandle.addEventListener('dblclick', () => {
    splitEl.style.setProperty('--split-ratio', '47%');
    try { localStorage.removeItem('dk-split-ratio'); } catch (_) {}
  });
}
initResizers();

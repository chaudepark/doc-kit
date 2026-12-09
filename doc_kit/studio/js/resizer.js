// Draggable Workspace Sidebar resizer (#side-handle) and Split Pane resizer (#split-handle).
// Each is a focusable separator: pointer (mouse, pen, touch) drags it, ← → move it, Home / End
// go to the ends, Enter or a double click resets it; aria-valuenow follows.
function initResizers() {
  const sideLimits = () => [160, Math.round(Math.min(460, Math.max(240, bodyEl.getBoundingClientRect().width * 0.45)))];
  const SIZES = {
    side: {
      handle: sideHandle, el: bodyEl, prop: '--side-w', unit: 'px', reset: 244, step: 16,
      load: () => localStorage.getItem('dk-side-w'),
      save: v => localStorage.setItem('dk-side-w', v),
      forget: () => localStorage.removeItem('dk-side-w'),
      limits: sideLimits,
      fromPointer: e => e.clientX - bodyEl.getBoundingClientRect().left,
    },
    split: {
      handle: splitHandle, el: splitEl, prop: '--split-ratio', unit: '%', reset: 47, step: 2,
      load: () => localStorage.getItem('dk-split-ratio'),
      save: v => localStorage.setItem('dk-split-ratio', v),
      forget: () => localStorage.removeItem('dk-split-ratio'),
      limits: () => [22, 78],
      fromPointer: e => { const r = splitEl.getBoundingClientRect(); return ((e.clientX - r.left) / r.width) * 100; },
    },
  };

  const current = s => {
    const v = parseFloat(s.el.style.getPropertyValue(s.prop));
    return Number.isFinite(v) ? v : s.reset;
  };
  const describe = s => {
    const [lo, hi] = s.limits();
    s.handle.setAttribute('aria-valuemin', String(lo));
    s.handle.setAttribute('aria-valuemax', String(hi));
    s.handle.setAttribute('aria-valuenow', String(current(s)));
  };
  function apply(s, value, save = true) {
    const [lo, hi] = s.limits();
    const v = Math.max(lo, Math.min(hi, value));
    const text = s.unit === 'px' ? Math.round(v) + 'px' : v.toFixed(1).replace(/\.0$/, '') + '%';
    s.el.style.setProperty(s.prop, text);
    describe(s);
    if (save) { try { s.save(text); } catch (_) {} }
  }
  function reset(s) {
    s.el.style.setProperty(s.prop, s.reset + s.unit);
    describe(s);
    try { s.forget(); } catch (_) {}
  }

  for (const s of Object.values(SIZES)) {
    let saved = '';
    try { saved = s.load() || ''; } catch (_) {}
    if (saved) s.el.style.setProperty(s.prop, saved);
    describe(s);
    s.handle.addEventListener('focus', () => describe(s));

    s.handle.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      s.handle.setPointerCapture?.(e.pointerId);
      s.handle.classList.add('dragging');
      bodyEl.classList.add('dragging');
      document.body.style.cursor = 'col-resize';
    });
    s.handle.addEventListener('pointermove', e => {
      if (s.handle.classList.contains('dragging')) apply(s, s.fromPointer(e));
    });
    const stop = () => {
      if (!s.handle.classList.contains('dragging')) return;
      s.handle.classList.remove('dragging');
      bodyEl.classList.remove('dragging');
      document.body.style.cursor = '';
    };
    s.handle.addEventListener('pointerup', stop);
    s.handle.addEventListener('pointercancel', stop);
    s.handle.addEventListener('dblclick', () => reset(s));
    s.handle.addEventListener('keydown', e => {
      const [lo, hi] = s.limits();
      const step = e.shiftKey ? s.step * 4 : s.step;
      const to = { ArrowLeft: current(s) - step, ArrowRight: current(s) + step, Home: lo, End: hi }[e.key];
      if (to !== undefined) { e.preventDefault(); apply(s, to); }
      else if (e.key === 'Enter') { e.preventDefault(); reset(s); }
    });
  }
}
initResizers();

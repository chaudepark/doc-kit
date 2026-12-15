const resizerSideLimits = () => [160, Math.round(Math.min(460, Math.max(240, bodyEl.getBoundingClientRect().width * 0.45)))];

function resizerSizes() {
  return {
    side: {
      handle: sideHandle, el: bodyEl, prop: '--side-w', unit: 'px', reset: 244, step: 16,
      load: () => localStorage.getItem('dk-side-w'),
      save: v => localStorage.setItem('dk-side-w', v),
      forget: () => localStorage.removeItem('dk-side-w'),
      limits: resizerSideLimits,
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
}

function resizerCurrent(s) {
  const v = parseFloat(s.el.style.getPropertyValue(s.prop));
  return Number.isFinite(v) ? v : s.reset;
}

function resizerDescribe(s) {
  const [lo, hi] = s.limits();
  s.handle.setAttribute('aria-valuemin', String(lo));
  s.handle.setAttribute('aria-valuemax', String(hi));
  s.handle.setAttribute('aria-valuenow', String(resizerCurrent(s)));
}

function resizerApply(s, value, save = true) {
  const [lo, hi] = s.limits();
  const v = Math.max(lo, Math.min(hi, value));
  const text = s.unit === 'px' ? Math.round(v) + 'px' : v.toFixed(1).replace(/\.0$/, '') + '%';
  s.el.style.setProperty(s.prop, text);
  resizerDescribe(s);
  if (save) { try { s.save(text); } catch (_) {} }
}

function resizerReset(s) {
  s.el.style.setProperty(s.prop, s.reset + s.unit);
  resizerDescribe(s);
  try { s.forget(); } catch (_) {}
}

function resizerRestore(s) {
  let saved = '';
  try { saved = s.load() || ''; } catch (_) {}
  if (saved) s.el.style.setProperty(s.prop, saved);
  resizerDescribe(s);
}

function resizerStartDrag(s, e) {
  if (e.button !== 0) return;
  e.preventDefault();
  s.handle.setPointerCapture?.(e.pointerId);
  s.handle.classList.add('dragging');
  bodyEl.classList.add('dragging');
  document.body.style.cursor = 'col-resize';
}

function resizerStopDrag(s) {
  if (!s.handle.classList.contains('dragging')) return;
  s.handle.classList.remove('dragging');
  bodyEl.classList.remove('dragging');
  document.body.style.cursor = '';
}

function resizerStepByKey(s, e) {
  const [lo, hi] = s.limits();
  const step = e.shiftKey ? s.step * 4 : s.step;
  const to = { ArrowLeft: resizerCurrent(s) - step, ArrowRight: resizerCurrent(s) + step, Home: lo, End: hi }[e.key];
  if (to !== undefined) { e.preventDefault(); resizerApply(s, to); }
  else if (e.key === 'Enter') { e.preventDefault(); resizerReset(s); }
}

function resizerListen(s) {
  const stop = () => resizerStopDrag(s);
  s.handle.addEventListener('focus', () => resizerDescribe(s));
  s.handle.addEventListener('pointerdown', e => resizerStartDrag(s, e));
  s.handle.addEventListener('pointermove', e => {
    if (s.handle.classList.contains('dragging')) resizerApply(s, s.fromPointer(e));
  });
  s.handle.addEventListener('pointerup', stop);
  s.handle.addEventListener('pointercancel', stop);
  s.handle.addEventListener('dblclick', () => resizerReset(s));
  s.handle.addEventListener('keydown', e => resizerStepByKey(s, e));
}

function initResizers() {
  for (const s of Object.values(resizerSizes())) {
    resizerRestore(s);
    resizerListen(s);
  }
}
initResizers();

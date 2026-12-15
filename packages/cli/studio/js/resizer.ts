import { forgetSideWidth, forgetSplitRatio, saveSideWidth, saveSplitRatio, savedSideWidth, savedSplitRatio } from './schemas/settings.ts';
import { bodyEl, sideHandle, splitEl, splitHandle } from './state.ts';

type ResizerSize = {
  readonly handle: HTMLElement;
  readonly el: HTMLElement;
  readonly prop: string;
  readonly unit: 'px' | '%';
  readonly reset: number;
  readonly step: number;
  readonly load: () => string | undefined;
  readonly save: (text: string) => void;
  readonly forget: () => void;
  readonly limits: () => readonly [number, number];
  readonly fromPointer: (event: PointerEvent) => number;
};

const resizerSideLimits = (): readonly [number, number] => [160, Math.round(Math.min(460, Math.max(240, bodyEl.getBoundingClientRect().width * 0.45)))];

function resizerSplitRatioAt(event: PointerEvent): number {
  const box = splitEl.getBoundingClientRect();
  return ((event.clientX - box.left) / box.width) * 100;
}

function resizerSizes(): Readonly<Record<'side' | 'split', ResizerSize>> {
  return {
    side: {
      handle: sideHandle, el: bodyEl, prop: '--side-w', unit: 'px', reset: 244, step: 16,
      load: savedSideWidth,
      save: saveSideWidth,
      forget: forgetSideWidth,
      limits: resizerSideLimits,
      fromPointer: event => event.clientX - bodyEl.getBoundingClientRect().left,
    },
    split: {
      handle: splitHandle, el: splitEl, prop: '--split-ratio', unit: '%', reset: 47, step: 2,
      load: savedSplitRatio,
      save: saveSplitRatio,
      forget: forgetSplitRatio,
      limits: () => [22, 78],
      fromPointer: resizerSplitRatioAt,
    },
  };
}

function resizerCurrent(size: ResizerSize): number {
  const value = parseFloat(size.el.style.getPropertyValue(size.prop));
  return Number.isFinite(value) ? value : size.reset;
}

function resizerDescribe(size: ResizerSize): void {
  const [low, high] = size.limits();
  size.handle.setAttribute('aria-valuemin', String(low));
  size.handle.setAttribute('aria-valuemax', String(high));
  size.handle.setAttribute('aria-valuenow', String(resizerCurrent(size)));
}

function resizerApply(size: ResizerSize, value: number, save = true): void {
  const [low, high] = size.limits();
  const clamped = Math.max(low, Math.min(high, value));
  const text = size.unit === 'px' ? Math.round(clamped) + 'px' : clamped.toFixed(1).replace(/\.0$/, '') + '%';
  size.el.style.setProperty(size.prop, text);
  resizerDescribe(size);
  if (save) size.save(text);
}

function resizerReset(size: ResizerSize): void {
  size.el.style.setProperty(size.prop, size.reset + size.unit);
  resizerDescribe(size);
  size.forget();
}

function resizerRestore(size: ResizerSize): void {
  const saved = size.load() || '';
  if (saved) size.el.style.setProperty(size.prop, saved);
  resizerDescribe(size);
}

function resizerStartDrag(size: ResizerSize, event: PointerEvent): void {
  if (event.button !== 0) return;
  event.preventDefault();
  size.handle.setPointerCapture?.(event.pointerId);
  size.handle.classList.add('dragging');
  bodyEl.classList.add('dragging');
  document.body.style.cursor = 'col-resize';
}

function resizerStopDrag(size: ResizerSize): void {
  if (!size.handle.classList.contains('dragging')) return;
  size.handle.classList.remove('dragging');
  bodyEl.classList.remove('dragging');
  document.body.style.cursor = '';
}

function resizerKeyTarget(size: ResizerSize, event: KeyboardEvent): number | undefined {
  const [low, high] = size.limits();
  const step = event.shiftKey ? size.step * 4 : size.step;
  const targets: Readonly<Record<string, number>> = { ArrowLeft: resizerCurrent(size) - step, ArrowRight: resizerCurrent(size) + step, Home: low, End: high };
  return targets[event.key];
}

function resizerStepByKey(size: ResizerSize, event: KeyboardEvent): void {
  const target = resizerKeyTarget(size, event);
  if (target !== undefined) {
    event.preventDefault();
    resizerApply(size, target);
    return;
  }
  if (event.key !== 'Enter') return;
  event.preventDefault();
  resizerReset(size);
}

function resizerListen(size: ResizerSize): void {
  const stop = (): void => resizerStopDrag(size);
  size.handle.addEventListener('focus', () => resizerDescribe(size));
  size.handle.addEventListener('pointerdown', event => resizerStartDrag(size, event));
  size.handle.addEventListener('pointermove', event => {
    if (size.handle.classList.contains('dragging')) resizerApply(size, size.fromPointer(event));
  });
  size.handle.addEventListener('pointerup', stop);
  size.handle.addEventListener('pointercancel', stop);
  size.handle.addEventListener('dblclick', () => resizerReset(size));
  size.handle.addEventListener('keydown', event => resizerStepByKey(size, event));
}

function initResizers(): void {
  for (const size of Object.values(resizerSizes())) {
    resizerRestore(size);
    resizerListen(size);
  }
}
initResizers();

export { initResizers, resizerApply, resizerCurrent, resizerDescribe, resizerReset, resizerRestore, resizerSideLimits, resizerSizes };

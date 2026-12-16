import { allMatching, isEnglish, markPressedWhere, onClick, setHidden } from './site-dom.ts';

const demoBody = document.getElementById('demo-body');
const demoSource = document.getElementById('demo-source');
const sourceButton = document.getElementById('demo-source-toggle');

function sourceButtonLabel(showing: boolean): string {
  if (showing) return isEnglish() ? 'Page' : 'ページ';
  return isEnglish() ? 'Source (⌘E)' : 'ソース (⌘E)';
}

function syncSourceLabel(): void {
  if (!sourceButton || !demoSource) return;
  const showing = !demoSource.hidden;
  sourceButton.setAttribute('aria-pressed', String(showing));
  sourceButton.textContent = sourceButtonLabel(showing);
}

function listenToSourceToggle(): void {
  if (!sourceButton || !demoBody || !demoSource) return;
  sourceButton.addEventListener('click', () => {
    const showSource = demoSource.hidden;
    demoSource.hidden = !showSource;
    demoBody.hidden = showSource;
    syncSourceLabel();
  });
}

function listenToDepthButtons(): void {
  const depthButtons = allMatching('[data-depth]');
  const deepBlocks = allMatching('[data-deep-block]');
  const simpleBlocks = allMatching('[data-simple-block]');
  onClick(depthButtons, pickedButton => {
    const mode = pickedButton.getAttribute('data-depth');
    markPressedWhere(depthButtons, button => button.getAttribute('data-depth') === mode);
    deepBlocks.forEach(block => setHidden(block, mode !== 'full'));
    simpleBlocks.forEach(block => setHidden(block, mode === 'full'));
  });
}

function listenToScaleButtons(): void {
  const scaleButtons = allMatching('[data-scale]');
  onClick(scaleButtons, pickedButton => {
    const scale = pickedButton.getAttribute('data-scale') ?? '';
    markPressedWhere(scaleButtons, button => button.getAttribute('data-scale') === scale);
    if (demoBody) demoBody.dataset['scale'] = scale;
  });
}

export { listenToDepthButtons, listenToScaleButtons, listenToSourceToggle, syncSourceLabel };

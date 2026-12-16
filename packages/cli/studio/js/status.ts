import { showUiText, studioLang } from './language.ts';
import { editor } from './editor.ts';
import { previewDepth } from './preview-store.ts';
import { appState, statCount, statPos } from './state.ts';

function readingMinutesThePreviewHeaderShows(): number {
  const minutes = appState.readingMinutes;
  const depth = previewDepth();
  if (depth === 'simple') return minutes.simple;
  return depth === 'full' ? minutes.full : minutes.initial;
}

function updateCursorStats(): void {
  const linesUpToTheCaret = editor.value.slice(0, editor.selectionStart).split('\n');
  showUiText(statPos, 'status.position', { line: linesUpToTheCaret.length, col: (linesUpToTheCaret.at(-1) ?? '').length + 1 });
  const chars = editor.value.replace(/\s+/g, '').length;
  showUiText(statCount, 'status.count', { chars: chars.toLocaleString(studioLang), mins: readingMinutesThePreviewHeaderShows() });
}

export { readingMinutesThePreviewHeaderShows, updateCursorStats };

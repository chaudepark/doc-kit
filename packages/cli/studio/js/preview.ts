import { compileMd, diagnoseMd, findingMessage, findingText, type Finding } from './compiler.ts';
import type { CompiledPage } from './compiler-shell.ts';
import { showText, showUiText, studioLang, uiCount, uiText } from './language.ts';
import { editor, editorView } from './editor.ts';
import { findBar, refreshFindMatches } from './find.ts';
import { markWarningsInEditor } from './marks.ts';
import { html, unwrapMarkup, type Markup } from './markup.ts';
import { previewDocument, previewParts, pvToken } from './preview-document.ts';
import { saveBrowserDraft } from './schemas/settings.ts';
import { IS_TAURI, KIT_CSS, KIT_JS, appState, docBody, docButton, docTitle, previewFrame, showToast, stat, syncButton } from './state.ts';
import { updateCursorStats } from './status.ts';

type DoctorMark = { readonly line: number; readonly message: string };

const RENDER_DELAY_MS = 55;

const doctorFindingHtml = (finding: Finding): Markup => html`<li><button type="button" class="st-pop-line" data-line="${finding.line}">${uiText('doctor.line', { line: finding.line })}</button> ${findingMessage(studioLang, finding)}</li>`;

function updateDoctor(markdown: string): DoctorMark[] {
  const { findings } = diagnoseMd(markdown);
  const count = findings.length;
  showText(docButton, count ? uiCount('doctor.button', count) : uiText('doctor.buttonClean'));
  showText(docTitle, count ? uiCount('doctor.title', count) : uiText('doctor.titleClean'));
  docButton.classList.toggle('warn', findings.length > 0);
  docBody.innerHTML = unwrapMarkup(findings.length
    ? html`<ul>${findings.map(doctorFindingHtml)}</ul>`
    : html`<p class="st-pop-ok">${uiText('doctor.clean')}</p>`);
  return findings.map(finding => ({ line: finding.line, message: uiText('doctor.mark', findingText(studioLang, finding)) }));
}

function postToPreview(message: Readonly<Record<string, unknown>>): boolean {
  const preview = previewFrame.contentWindow;
  if (!appState.pvLoaded || !preview) return false;
  preview.postMessage({ dk: 'studio', s: appState.pvSession, ...message }, '*');
  return true;
}

function syncPreviewScroll(): void {
  if (!appState.syncScroll) return;
  const view = editorView.container;
  const maxEd = Math.max(1, view.scrollHeight - view.clientHeight);
  postToPreview({ type: 'scroll', ratio: Math.max(0, Math.min(1, view.scrollTop / maxEd)) });
}

let renderTimer: ReturnType<typeof setTimeout> | number = 0;

function renderSoon(): void {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(render, RENDER_DELAY_MS);
}

function showCompiledPage(compiled: CompiledPage): void {
  appState.lastHtml = compiled.fullHtml;
  appState.readingMinutes = compiled.readingMinutes;
  const { shell, parts } = previewParts(compiled);
  if (appState.pvLoaded && shell === appState.pvShell) {
    postToPreview({ type: 'patch', ...parts });
    return;
  }
  appState.pvLoaded = false;
  appState.pvShell = shell;
  appState.pvSession = pvToken();
  previewFrame.srcdoc = previewDocument(compiled, appState.pvSession, pvToken());
}

function keepBrowserDraftButNeverOnDesktop(): void {
  if (IS_TAURI) return;
  saveBrowserDraft(editor.value);
}

const renderStats = (startedAt: number): string => `${(performance.now() - startedAt).toFixed(1)}ms · ${(new Blob([appState.lastHtml]).size / 1024).toFixed(1)} KB`;

function render(): void {
  clearTimeout(renderTimer);
  const startedAt = performance.now();
  const compiled = compileMd(editor.value, appState.currentName, { kitCss: KIT_CSS, kitJs: KIT_JS, messageLang: studioLang });
  showCompiledPage(compiled);
  markWarningsInEditor([...compiled.warnings, ...updateDoctor(editor.value)]);
  updateCursorStats();
  if (findBar.classList.contains('open')) refreshFindMatches(false);
  stat.textContent = renderStats(startedAt);
  keepBrowserDraftButNeverOnDesktop();
}

function syncPreviewScrollOnTheNextFrame(): void {
  if (!appState.syncScroll) return;
  if (appState.scrollRaf) cancelAnimationFrame(appState.scrollRaf);
  appState.scrollRaf = requestAnimationFrame(() => {
    appState.scrollRaf = 0;
    syncPreviewScroll();
  });
}

function toggleSyncScroll(): void {
  appState.syncScroll = !appState.syncScroll;
  syncButton.setAttribute('aria-pressed', appState.syncScroll ? 'true' : 'false');
  showUiText(syncButton, appState.syncScroll ? 'sync.on' : 'sync.off');
  showToast(syncButton.textContent);
}

editorView.container.addEventListener('scroll', syncPreviewScrollOnTheNextFrame);
syncButton.addEventListener('click', toggleSyncScroll);

export { doctorFindingHtml, keepBrowserDraftButNeverOnDesktop, postToPreview, render, renderSoon, showCompiledPage, syncPreviewScroll, syncPreviewScrollOnTheNextFrame, toggleSyncScroll, updateDoctor };

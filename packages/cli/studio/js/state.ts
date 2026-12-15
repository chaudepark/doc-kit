import { hasDesktopBridge, invokeDesktop } from './schemas/desktop.ts';
import { isEnabledAndShown, isShownFocusTarget, pageElement } from './schemas/page.ts';
import { savedEditorFontSize } from './schemas/settings.ts';

const KIT_CSS = pageElement('kit-css').textContent;
const KIT_JS = pageElement('kit-js').textContent;

const studioElementsNamedByTheirId = { ed: pageElement('ed'), pv: pageElement('pv') };
const { ed, pv } = studioElementsNamedByTheirId;
const stat = pageElement('stat');
const statPos = pageElement('stat-pos');
const statCount = pageElement('stat-count');
const statHist = pageElement('stat-hist');
const bodyEl = pageElement('st-body');
const splitEl = pageElement('st-split');
const sideHandle = pageElement('side-handle');
const splitHandle = pageElement('split-handle');
const fileLabel = pageElement('file-label');
const fileNameEl = pageElement('file-name');
const sideList = pageElement('side-list');
const sideTitle = pageElement('side-title');
const sideFilter = pageElement('side-filter');
const docBtn = pageElement('btn-doctor');
const docPop = pageElement('doc-pop');
const docTitle = pageElement('doc-pop-title');
const docBody = pageElement('doc-pop-body');
const undoBtn = pageElement('btn-undo');
const redoBtn = pageElement('btn-redo');
const exportBtn = pageElement('btn-export-menu');
const exportMenu = pageElement('export-menu');
const moreBtn = pageElement('btn-more-blocks');
const moreMenu = pageElement('more-blocks-menu');
const cmdBg = pageElement('cmd-palette');
const cmdIn = pageElement('cmd-in');
const cmdList = pageElement('cmd-list');
const slashMenu = pageElement('slash-menu');
const syncBtn = pageElement('btn-sync');
const toastEl = pageElement('toast');
const envBadge = pageElement('env-badge');
const dropEl = pageElement('drop-overlay');
const linkMod = pageElement('link-modal');
const linkUrlEl = pageElement('link-url');
const linkCancelBtn = pageElement('link-cancel');

const IS_TAURI = hasDesktopBridge();
const tauriInvoke = (cmd: string, args: object = {}): unknown => invokeDesktop(cmd, args);
const STUDIO_TOKEN = (document.querySelector('meta[name="dk-studio-token"]')?.getAttribute('content') || '');
const studioApiHeaders = (extra: Readonly<Record<string, string>> = {}): Record<string, string> => Object.assign(STUDIO_TOKEN ? { 'X-Dockit-Token': STUDIO_TOKEN } : {}, extra);

type StudioState = {
  isStudioServer: boolean;
  syncScroll: boolean;
  currentPath: string | null;
  currentName: string;
  fileHandle: unknown;
  isDirty: boolean;
  docSeq: number;
  lastHtml: string;
  readingMinutes: { full: number; simple: number; initial: number };
  toastTimer: ReturnType<typeof setTimeout> | number;
  workspaceFiles: unknown[];
  workspaceRoot: string | null;
  sideTab: string;
  pvLoaded: boolean;
  pvShell: string;
  pvSession: string;
  pvScrollY: number;
  scrollRaf: number;
  edFontSize: number;
};

const appState: StudioState = {
  isStudioServer: false,
  syncScroll: true,
  currentPath: null,
  currentName: 'untitled.md',
  fileHandle: null,
  isDirty: false,
  docSeq: 0,
  lastHtml: '',
  readingMinutes: { full: 1, simple: 1, initial: 1 },
  toastTimer: 0,
  workspaceFiles: [],
  workspaceRoot: null,
  sideTab: 'files',
  pvLoaded: false,
  pvShell: '',
  pvSession: '',
  pvScrollY: 0,
  scrollRaf: 0,
  edFontSize: 14.4,
};

function restoreEditorFontSize(): void {
  const size = savedEditorFontSize();
  if (size === undefined || size < 11 || size > 24) return;
  appState.edFontSize = size;
  document.documentElement.style.setProperty('--ed-size', size + 'px');
}
restoreEditorFontSize();

type ImeKeyEvent = { readonly isComposing?: boolean; readonly keyCode?: number; readonly key?: string };

const esc = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const visW = (text: string): number => [...text.replace(/<[^>]+>|[`*~\[\]]/g, '')].reduce((width, char) => width + (char > '\u2e7f' ? 2 : 1), 0);
const errorText = (error: unknown): string => (error && typeof error === 'object' && 'message' in error && error.message ? String(error.message) : String(error));
const isImeComposing = (event: ImeKeyEvent | null | undefined): boolean => Boolean(event && (event.isComposing || event.keyCode === 229 || event.key === 'Process'));

const focusablesIn = (root: ParentNode): HTMLElement[] => [...root.querySelectorAll('button, input, textarea, select, [tabindex="0"]')].filter(isEnabledAndShown);

function tabTarget(event: KeyboardEvent, root: Node, ends: readonly [HTMLElement, HTMLElement]): HTMLElement | undefined {
  const [first, last] = ends;
  const active = document.activeElement;
  if (!root.contains(active)) return first;
  if (event.shiftKey && active === first) return last;
  if (!event.shiftKey && active === last) return first;
  return undefined;
}

function trapTab(event: KeyboardEvent, root: ParentNode & Node): void {
  if (event.key !== 'Tab') return;
  const focusables = focusablesIn(root);
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (first === undefined || last === undefined) return;
  const target = tabTarget(event, root, [first, last]);
  if (target === undefined) return;
  event.preventDefault();
  target.focus();
}

function restoreFocus(previous: Element | null, fallback: HTMLElement | null): void {
  const owner = previous && previous.closest ? previous.closest('.st-menu-wrap')?.querySelector('[aria-haspopup]') : null;
  const target = [previous, owner].find(isShownFocusTarget) || fallback;
  if (target && typeof target.focus === 'function') target.focus();
}

function showToast(message: string): void {
  toastEl.textContent = message;
  toastEl.classList.add('show');
  clearTimeout(appState.toastTimer);
  appState.toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1800);
}

function syncNativeDirty(dirty: unknown): void {
  if (!IS_TAURI) return;
  try {
    Promise.resolve(tauriInvoke('set_dirty_state', { dirty: Boolean(dirty) })).catch(() => {});
  } catch {}
}

function setFileMeta(name: string | null | undefined, path: string | null = null, dirty = false): void {
  appState.currentName = name || 'untitled.md';
  appState.currentPath = path;
  appState.isDirty = dirty;
  fileNameEl.textContent = appState.currentName;
  fileLabel.title = path || appState.currentName;
  fileLabel.classList.toggle('dirty', dirty);
  document.title = (dirty ? '• ' : '') + appState.currentName + ' — doc-kit Studio';
  sideList.querySelectorAll<HTMLElement>('.st-side-item').forEach(item => item.classList.toggle('active', Boolean(path) && item.title === path));
  syncNativeDirty(dirty);
}

function markDirty(dirty = true): void {
  if (appState.isDirty === dirty) return;
  appState.isDirty = dirty;
  fileLabel.classList.toggle('dirty', dirty);
  document.title = (dirty ? '• ' : '') + appState.currentName + ' — doc-kit Studio';
  syncNativeDirty(dirty);
}

function setViewMode(mode: string): void {
  splitEl.dataset['mode'] = mode;
  document.querySelectorAll<HTMLElement>('[data-view]').forEach(button => button.setAttribute('aria-pressed', button.dataset['view'] === mode ? 'true' : 'false'));
  if (mode === 'preview' && document.activeElement === ed) ed.blur();
}

const inReadingView = (): boolean => splitEl.dataset['mode'] === 'preview';

function toggleReadingView(): void {
  const leavingReadingView = inReadingView();
  setViewMode(leavingReadingView ? 'split' : 'preview');
  if (leavingReadingView) ed.focus();
}

function showEditorIfReading(): void {
  if (inReadingView()) setViewMode('split');
}

const viewForDocument = (text: string, existingFile: unknown): string => (existingFile && text.trim() ? 'preview' : 'split');

export { KIT_CSS, KIT_JS, IS_TAURI, STUDIO_TOKEN, appState, bodyEl, cmdBg, cmdIn, cmdList, docBody, docBtn, docPop, docTitle, dropEl, ed, envBadge, errorText, esc, exportBtn, exportMenu, fileLabel, fileNameEl, focusablesIn, inReadingView, isImeComposing, linkCancelBtn, linkMod, linkUrlEl, markDirty, moreBtn, moreMenu, pv, redoBtn, restoreFocus, setFileMeta, setViewMode, showEditorIfReading, showToast, sideFilter, sideHandle, sideList, sideTitle, slashMenu, splitEl, splitHandle, stat, statCount, statHist, statPos, studioApiHeaders, syncBtn, syncNativeDirty, tauriInvoke, toastEl, toggleReadingView, trapTab, undoBtn, viewForDocument, visW };

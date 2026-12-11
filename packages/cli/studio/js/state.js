const KIT_CSS = document.getElementById('kit-css').textContent;
const KIT_JS = document.getElementById('kit-js').textContent;

const ed = document.getElementById('ed');
const pv = document.getElementById('pv');
const stat = document.getElementById('stat');
const statPos = document.getElementById('stat-pos');
const statCount = document.getElementById('stat-count');
const statHist = document.getElementById('stat-hist');
const bodyEl = document.getElementById('st-body');
const splitEl = document.getElementById('st-split');
const sideHandle = document.getElementById('side-handle');
const splitHandle = document.getElementById('split-handle');
const fileLabel = document.getElementById('file-label');
const fileNameEl = document.getElementById('file-name');
const sideList = document.getElementById('side-list');
const sideTitle = document.getElementById('side-title');
const sideFilter = document.getElementById('side-filter');
const docBtn = document.getElementById('btn-doctor');
const docPop = document.getElementById('doc-pop');
const docTitle = document.getElementById('doc-pop-title');
const docBody = document.getElementById('doc-pop-body');
const undoBtn = document.getElementById('btn-undo');
const redoBtn = document.getElementById('btn-redo');
const exportBtn = document.getElementById('btn-export-menu');
const exportMenu = document.getElementById('export-menu');
const moreBtn = document.getElementById('btn-more-blocks');
const moreMenu = document.getElementById('more-blocks-menu');
const cmdBg = document.getElementById('cmd-palette');
const cmdIn = document.getElementById('cmd-in');
const cmdList = document.getElementById('cmd-list');
const slashMenu = document.getElementById('slash-menu');
const syncBtn = document.getElementById('btn-sync');
const toastEl = document.getElementById('toast');
const envBadge = document.getElementById('env-badge');
const dropEl = document.getElementById('drop-overlay');
const linkMod = document.getElementById('link-modal');
const linkUrlEl = document.getElementById('link-url');
const linkCancelBtn = document.getElementById('link-cancel');

const IS_TAURI = Boolean(window.__TAURI_INTERNALS__ && typeof window.__TAURI_INTERNALS__.invoke === 'function');
const tauriInvoke = (cmd, args = {}) => window.__TAURI_INTERNALS__.invoke(cmd, args);
const STUDIO_TOKEN = (document.querySelector('meta[name="dk-studio-token"]')?.getAttribute('content') || '');
const studioApiHeaders = (extra = {}) => Object.assign(STUDIO_TOKEN ? { 'X-Dockit-Token': STUDIO_TOKEN } : {}, extra);

const appState = {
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

try {
  const sf = parseFloat(localStorage.getItem('dk-ed-size'));
  if (sf >= 11 && sf <= 24) {
    appState.edFontSize = sf;
    document.documentElement.style.setProperty('--ed-size', sf + 'px');
  }
} catch (_) {}

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const visW = s => [...s.replace(/<[^>]+>|[`*~\[\]]/g, '')].reduce((a, c) => a + (c > '\u2e7f' ? 2 : 1), 0);
const errorText = e => (e && typeof e === 'object' && e.message ? e.message : String(e));
const isImeComposing = e => Boolean(e && (e.isComposing || e.keyCode === 229 || e.key === 'Process'));

const focusablesIn = root => [...root.querySelectorAll('button, input, textarea, select, [tabindex="0"]')]
  .filter(el => !el.disabled && !el.hidden && el.offsetParent !== null);
function trapTab(e, root) {
  if (e.key !== 'Tab') return;
  const f = focusablesIn(root);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1], at = document.activeElement;
  if (!root.contains(at)) { e.preventDefault(); first.focus(); }
  else if (e.shiftKey && at === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
}
function restoreFocus(el, fallback) {
  const shown = x => x && x !== document.body && x.isConnected !== false && typeof x.focus === 'function' && x.offsetParent !== null;
  const owner = el && el.closest ? el.closest('.st-menu-wrap')?.querySelector('[aria-haspopup]') : null;
  const t = [el, owner].find(shown) || fallback;
  if (t && typeof t.focus === 'function') t.focus();
}

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(appState.toastTimer);
  appState.toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1800);
}

function syncNativeDirty(v) {
  if (!IS_TAURI) return;
  try {
    Promise.resolve(tauriInvoke('set_dirty_state', { dirty: Boolean(v) })).catch(() => {});
  } catch (_) {}
}

function setFileMeta(name, path = null, dirty = false) {
  appState.currentName = name || 'untitled.md';
  appState.currentPath = path;
  appState.isDirty = dirty;
  fileNameEl.textContent = appState.currentName;
  fileLabel.title = path || appState.currentName;
  fileLabel.classList.toggle('dirty', dirty);
  document.title = (dirty ? '• ' : '') + appState.currentName + ' — doc-kit Studio';
  sideList.querySelectorAll('.st-side-item').forEach(x => x.classList.toggle('active', Boolean(path) && x.title === path));
  syncNativeDirty(dirty);
}

function markDirty(v = true) {
  if (appState.isDirty !== v) {
    appState.isDirty = v;
    fileLabel.classList.toggle('dirty', v);
    document.title = (v ? '• ' : '') + appState.currentName + ' — doc-kit Studio';
    syncNativeDirty(v);
  }
}

function setEditorZoom(delta) {
  appState.edFontSize = delta === 0 ? 14.4 : Math.max(11, Math.min(24, Math.round((appState.edFontSize + delta) * 10) / 10));
  document.documentElement.style.setProperty('--ed-size', appState.edFontSize + 'px');
  layoutEditorMarks();
  try { localStorage.setItem('dk-ed-size', String(appState.edFontSize)); } catch (_) {}
  showToast(ui('toast.editorSize', { size: Math.round(appState.edFontSize) }));
}

function setViewMode(mode) {
  splitEl.dataset.mode = mode;
  document.querySelectorAll('[data-view]').forEach(x => x.setAttribute('aria-pressed', x.dataset.view === mode ? 'true' : 'false'));
  if (mode === 'preview' && document.activeElement === ed) ed.blur();
}

const inReadingView = () => splitEl.dataset.mode === 'preview';

function toggleReadingView() {
  const leavingReadingView = inReadingView();
  setViewMode(leavingReadingView ? 'split' : 'preview');
  if (leavingReadingView) ed.focus();
}

function showEditorIfReading() {
  if (inReadingView()) setViewMode('split');
}

const viewForDocument = (text, existingFile) => (existingFile && text.trim() ? 'preview' : 'split');

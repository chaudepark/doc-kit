function updateCursorStats() {
  const pos = editor.selectionStart;
  const ls = editor.value.slice(0, pos).split('\n');
  showUiText(statPos, 'status.position', { line: ls.length, col: ls[ls.length - 1].length + 1 });
  const chars = editor.value.replace(/\s+/g, '').length;
  showUiText(statCount, 'status.count', { chars: chars.toLocaleString(studioLang), mins: readingMinutesThePreviewHeaderShows() });
}

const READING_DEPTHS = new Set(['simple', 'full']);
function readingMinutesThePreviewHeaderShows() {
  const minutes = appState.readingMinutes;
  const depth = previewSettingsAndChecklistTicksForThisSession.get('dk-depth');
  return READING_DEPTHS.has(depth) ? minutes[depth] : minutes.initial;
}

const doctorFindingHtml = f => html`<li><button type="button" class="st-pop-line" data-line="${f.line}">${uiText('doctor.line', { line: f.line })}</button> ${findingMessage(studioLang, f)}</li>`;

function updateDoctor(md) {
  const { findings } = diagnoseMd(md);
  const count = findings.length;
  showText(docButton, count ? uiCount('doctor.button', count) : uiText('doctor.buttonClean'));
  showText(docTitle, count ? uiCount('doctor.title', count) : uiText('doctor.titleClean'));
  docButton.classList.toggle('warn', findings.length > 0);
  docBody.innerHTML = unwrapMarkup(findings.length
    ? html`<ul>${findings.map(doctorFindingHtml)}</ul>`
    : html`<p class="st-pop-ok">${uiText('doctor.clean')}</p>`);
  return findings.map(f => ({ line: f.line, message: uiText('doctor.mark', findingText(studioLang, f)) }));
}

const PV_BRIDGE_JS = document.getElementById('pv-bridge')?.textContent || '';
const PV_STORE_KEY = /^dk-(?:theme|scale|depth|chk:[^\n]{0,400})$/;
const previewSettingsAndChecklistTicksForThisSession = new Map();
const PREVIEW_STORED_VALUE_MAX_LENGTH = 65536;
const PREVIEW_STORED_KEYS_MAX = 200;

function pvToken() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
}

function postToPreview(msg) {
  if (!appState.pvLoaded || !previewFrame.contentWindow) return false;
  previewFrame.contentWindow.postMessage(Object.assign({ dk: 'studio', s: appState.pvSession }, msg), '*');
  return true;
}

function syncPreviewScroll() {
  if (!appState.syncScroll) return;
  const view = editorView.container;
  const maxEd = Math.max(1, view.scrollHeight - view.clientHeight);
  postToPreview({ type: 'scroll', ratio: Math.max(0, Math.min(1, view.scrollTop / maxEd)) });
}

function onPreviewLink(href) {
  if (/^https?:/i.test(href)) { openExternalLink(href); return; }
  if (typeof workspaceLinkTarget === 'function' && workspaceLinkTarget(href)) { openPreviewLink(href); return; }
  showToast(uiText('toast.previewLinkBlocked'));
}

const PREVIEW_MESSAGE_HANDLERS = new Map([
  ['ready', onPreviewReady],
  ['scroll', rememberPreviewScrollPosition],
  ['store', keepPreviewSettingAndRecountTheReadingTime],
  ['link', followPreviewLink],
]);

function onPreviewMessage(ev) {
  const m = ev.data;
  if (!isFromCurrentPreviewWindow(ev)) return;
  if (!isMessageOfCurrentPreviewSession(m)) return;
  const handle = PREVIEW_MESSAGE_HANDLERS.get(m.type);
  if (handle) handle(m);
}

function isFromCurrentPreviewWindow(ev) {
  return Boolean(previewFrame.contentWindow) && ev.source === previewFrame.contentWindow && ev.origin === 'null';
}

function isMessageOfCurrentPreviewSession(m) {
  return Boolean(m) && typeof m === 'object' && m.dk === 'pv' && m.s === appState.pvSession && typeof m.type === 'string';
}

function onPreviewReady() {
  appState.pvLoaded = true;
  if (appState.syncScroll) { syncPreviewScroll(); return; }
  if (appState.pvScrollY > 0) postToPreview({ type: 'scroll', y: appState.pvScrollY });
}

function rememberPreviewScrollPosition(m) {
  if (Number.isFinite(m.y) && m.y >= 0) appState.pvScrollY = m.y;
}

function keepPreviewSettingForThisSession(m) {
  if (typeof m.key !== 'string' || !PV_STORE_KEY.test(m.key)) return;
  if (m.value === null) { previewSettingsAndChecklistTicksForThisSession.delete(m.key); return; }
  if (previewValueFitsSessionMemory(m)) previewSettingsAndChecklistTicksForThisSession.set(m.key, m.value);
}

function keepPreviewSettingAndRecountTheReadingTime(m) {
  keepPreviewSettingForThisSession(m);
  updateCursorStats();
}

function previewValueFitsSessionMemory(m) {
  const memory = previewSettingsAndChecklistTicksForThisSession;
  return typeof m.value === 'string' && m.value.length <= PREVIEW_STORED_VALUE_MAX_LENGTH && (memory.has(m.key) || memory.size < PREVIEW_STORED_KEYS_MAX);
}

function followPreviewLink(m) {
  if (typeof m.href === 'string') onPreviewLink(m.href);
}
window.addEventListener('message', onPreviewMessage);

const PAGE_OWN_CSP_META = /<meta http-equiv="Content-Security-Policy" content="[^"]*">\n?/;
function previewDocument(c, session, nonce) {
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'">`;
  const store = esc(JSON.stringify(Object.fromEntries(previewSettingsAndChecklistTicksForThisSession)));
  const bridge = `<script nonce="${nonce}" data-session="${session}" data-store="${store}">${PV_BRIDGE_JS}</` + 'script>';
  const kitTag = `<script>${KIT_JS}</` + 'script>';
  let html = c.fullHtml.replace(PAGE_OWN_CSP_META, '').replace('<head>', () => `<head>${csp}`).replace('</head>', () => '<style data-preview-calm>html{scroll-behavior:auto!important}</style></head>');
  const at = html.lastIndexOf(kitTag);
  if (at >= 0) html = html.slice(0, at) + bridge + `<script nonce="${nonce}">${KIT_JS}</` + 'script>' + html.slice(at + kitTag.length);
  else html = html.replace('</body>', () => bridge + '</body>');
  return html;
}

function previewParts(c) {
  const html = c.fullHtml;
  const cuts = [];
  const cut = (name, open, close, from) => {
    const a = from < 0 ? -1 : html.indexOf(open, from);
    if (a < 0) return -1;
    const b = name === 'main' ? a + open.length + c.mainHtml.length : html.indexOf(close, a + open.length);
    if (b < 0 || html.slice(b, b + close.length) !== close) return -1;
    cuts.push([name, a + open.length, b]);
    return b;
  };
  cut('title', '<title>', '</title>', 0);
  const headerStart = html.indexOf('<header class="dk-header">');
  cut('readtime', '<span class="dk-readtime" ', '</span>', headerStart);
  const h1Start = headerStart < 0 ? -1 : html.indexOf('<h1', headerStart);
  if (h1Start >= 0) cut('h1', html.slice(h1Start, html.indexOf('>', h1Start) + 1), '</h1>', h1Start);
  cut('toc', '<ol>', '</ol>', html.indexOf('<aside class="dk-toc"'));
  cut('main', '<main class="dk-main" id="all">\n', '\n</main>', 0);
  cut('data', '<script id="dk-data" type="application/json">', '</' + 'script>', 0);
  const parts = {};
  let shell = '', at = 0;
  for (const [name, a, b] of cuts.sort((x, y) => x[1] - y[1])) {
    if (a < at) return { shell: html, parts: {} };
    shell += html.slice(at, a) + '\u0000' + name;
    parts[name] = html.slice(a, b);
    at = b;
  }
  return { shell: shell + html.slice(at), parts };
}

let renderTimer = 0;

function renderSoon() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(render, 55);
}

function render() {
  clearTimeout(renderTimer);
  const t0 = performance.now();
  const c = compileMd(editor.value, appState.currentName, { kitCss: KIT_CSS, kitJs: KIT_JS, messageLang: studioLang });
  appState.lastHtml = c.fullHtml;
  appState.readingMinutes = c.readingMinutes;
  const { shell, parts } = previewParts(c);

  if (appState.pvLoaded && shell === appState.pvShell) {
    postToPreview(Object.assign({ type: 'patch' }, parts));
  } else {
    appState.pvLoaded = false;
    appState.pvShell = shell;
    appState.pvSession = pvToken();
    previewFrame.srcdoc = previewDocument(c, appState.pvSession, pvToken());
  }

  markWarningsInEditor([...c.warnings, ...updateDoctor(editor.value)]);
  updateCursorStats();
  if (findBar.classList.contains('open')) refreshFindMatches(false);
  stat.textContent = `${(performance.now() - t0).toFixed(1)}ms · ${(new Blob([appState.lastHtml]).size / 1024).toFixed(1)} KB`;
  keepBrowserDraftButNeverOnDesktop();
}

function keepBrowserDraftButNeverOnDesktop() {
  if (IS_TAURI) return;
  try { localStorage.setItem('dk-studio-draft', editor.value); } catch (_) {}
}

editorView.container.addEventListener('scroll', () => {
  if (!appState.syncScroll) return;
  if (appState.scrollRaf) cancelAnimationFrame(appState.scrollRaf);
  appState.scrollRaf = requestAnimationFrame(() => { appState.scrollRaf = 0; syncPreviewScroll(); });
});

function toggleSyncScroll() {
  appState.syncScroll = !appState.syncScroll;
  syncButton.setAttribute('aria-pressed', appState.syncScroll ? 'true' : 'false');
  showUiText(syncButton, appState.syncScroll ? 'sync.on' : 'sync.off');
  showToast(syncButton.textContent);
}
syncButton.addEventListener('click', toggleSyncScroll);

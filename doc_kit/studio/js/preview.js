// Zero-flicker in-place preview DOM patcher, telemetry, Doctor badge, and crisp instant scroll sync
function updateCursorStats() {
  const pos = ed.selectionStart;
  const ls = ed.value.slice(0, pos).split('\n');
  statPos.textContent = `Ln ${ls.length}, Col ${ls[ls.length - 1].length + 1}`;
  const chars = ed.value.replace(/\s+/g, '').length;
  const mins = Math.max(1, Math.round(chars / 550));
  statCount.textContent = `${chars.toLocaleString()} 文字 · 約 ${mins} 分`;
}

function updateDoctor(md) {
  const d = diagnoseMd(md);
  docBtn.textContent = `Doctor ${d.score} · ${d.grade}`;
  docBtn.classList.toggle('warn', d.score < 90 && d.score >= 75);
  docBtn.classList.toggle('bad', d.score < 75);
  docTitle.textContent = `doc-kit Doctor — ${d.score}/100 (${d.grade})`;
  docBody.innerHTML = d.findings.length
    ? `<ul>${d.findings.map(f => `<li>${esc(f)}</li>`).join('')}</ul>`
    : `<p class="st-pop-ok">✓ ${d.ja ? '認知負荷の問題は見つかりませんでした。すっきり読みやすい構成です！' : 'No cognitive-load issues found. Crisp and scannable!'}</p>`;
}

// The preview is a sandbox with an opaque origin (no allow-same-origin): Studio never touches its
// document. It loads one page per srcdoc with a per-load session id and script nonce, and the
// bridge inside it (#pv-bridge in index.html) and this file exchange a few small messages.
const PV_BRIDGE_JS = document.getElementById('pv-bridge')?.textContent || '';
const PV_STORE_KEY = /^dk-(?:theme|scale|depth|chk:[^\n]{0,400})$/;
const pvMemory = new Map(); // the page script's settings and checklist ticks, for this session only

function pvToken() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
}

function postToPreview(msg) {
  if (!appState.pvLoaded || !pv.contentWindow) return false;
  pv.contentWindow.postMessage(Object.assign({ dk: 'studio', s: appState.pvSession }, msg), '*');
  return true;
}

function syncPreviewScroll() {
  if (!appState.syncScroll) return;
  const maxEd = Math.max(1, ed.scrollHeight - ed.clientHeight);
  postToPreview({ type: 'scroll', ratio: Math.max(0, Math.min(1, ed.scrollTop / maxEd)) });
}

// External links stay blocked (Studio is offline by design); a link to a Markdown file of the open
// workspace opens it in Studio; anything else is not followed
function onPreviewLink(href) {
  if (/^https?:/i.test(href)) { showToast('オフライン保護のためプレビューからの外部アクセスをブロックしました'); return; }
  if (typeof workspaceLinkTarget === 'function' && workspaceLinkTarget(href)) { openPreviewLink(href); return; }
  showToast('プレビュー内リンクの画面遷移をブロックしました');
}

// Only messages from the current preview page, with its session id and a known shape, are read
function onPreviewMessage(ev) {
  const m = ev.data;
  if (!pv.contentWindow || ev.source !== pv.contentWindow || ev.origin !== 'null') return;
  if (!m || typeof m !== 'object' || m.dk !== 'pv' || m.s !== appState.pvSession || typeof m.type !== 'string') return;
  if (m.type === 'ready') {
    appState.pvLoaded = true;
    if (appState.syncScroll) syncPreviewScroll();
    else if (appState.pvScrollY > 0) postToPreview({ type: 'scroll', y: appState.pvScrollY });
  } else if (m.type === 'scroll') {
    if (Number.isFinite(m.y) && m.y >= 0) appState.pvScrollY = m.y;
  } else if (m.type === 'store') {
    if (typeof m.key !== 'string' || !PV_STORE_KEY.test(m.key)) return;
    if (m.value === null) pvMemory.delete(m.key);
    else if (typeof m.value === 'string' && m.value.length <= 65536 && (pvMemory.has(m.key) || pvMemory.size < 200)) pvMemory.set(m.key, m.value);
  } else if (m.type === 'link') {
    if (typeof m.href === 'string') onPreviewLink(m.href);
  }
}
window.addEventListener('message', onPreviewMessage);

function previewDocument(c, session, nonce) {
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'">`;
  const store = esc(JSON.stringify(Object.fromEntries(pvMemory)));
  const bridge = `<script nonce="${nonce}" data-session="${session}" data-store="${store}">${PV_BRIDGE_JS}</` + 'script>';
  const kitTag = `<script>${KIT_JS}</` + 'script>';
  let html = c.fullHtml.replace('<head>', () => `<head>${csp}`).replace('</head>', () => '<style data-preview-calm>html{scroll-behavior:auto!important}</style></head>');
  const at = html.lastIndexOf(kitTag);
  if (at >= 0) html = html.slice(0, at) + bridge + `<script nonce="${nonce}">${KIT_JS}</` + 'script>' + html.slice(at + kitTag.length);
  else html = html.replace('</body>', () => bridge + '</body>');
  return html;
}

// What a typing edit changes is cut out of the page: its title, the H1, the TOC entries, the <main>
// body and the page data (search, terms, glossary). When the rest is unchanged the preview is patched
// with those parts; any other change (badge, lead, controls, glossary size) reloads the page script.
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
  const hdr = html.indexOf('<header class="dk-header">');
  if (hdr >= 0) {
    const h1 = html.indexOf('<h1', hdr);
    if (h1 >= 0) cut('h1', html.slice(h1, html.indexOf('>', h1) + 1), '</h1>', h1);
  }
  cut('toc', '<ol>', '</ol>', html.indexOf('<aside class="dk-toc">'));
  cut('main', '<main class="dk-main" id="all">', '</main>', 0);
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

function render() {
  const t0 = performance.now();
  const c = compileMd(ed.value);
  appState.lastHtml = c.fullHtml;
  const { shell, parts } = previewParts(c);

  if (appState.pvLoaded && shell === appState.pvShell) {
    postToPreview(Object.assign({ type: 'patch' }, parts));
  } else {
    appState.pvLoaded = false;
    appState.pvShell = shell;
    appState.pvSession = pvToken();
    pv.srcdoc = previewDocument(c, appState.pvSession, pvToken());
  }

  updateDoctor(ed.value);
  updateCursorStats();
  if (findBar.classList.contains('open')) refreshFindMatches(false);
  stat.textContent = `${(performance.now() - t0).toFixed(1)}ms · ${(new Blob([appState.lastHtml]).size / 1024).toFixed(1)} KB`;
  // Never leave plaintext confidential documents in WebView localStorage on desktop!
  if (!IS_TAURI) {
    try { localStorage.setItem('dk-studio-draft', ed.value); } catch (_) {}
  }
}

ed.addEventListener('scroll', () => {
  if (!appState.syncScroll) return;
  if (appState.scrollRaf) cancelAnimationFrame(appState.scrollRaf);
  appState.scrollRaf = requestAnimationFrame(() => { appState.scrollRaf = 0; syncPreviewScroll(); });
});

function toggleSyncScroll() {
  appState.syncScroll = !appState.syncScroll;
  syncBtn.setAttribute('aria-pressed', appState.syncScroll ? 'true' : 'false');
  syncBtn.textContent = appState.syncScroll ? '連動スクロール ON' : '連動スクロール OFF';
  showToast(appState.syncScroll ? '連動スクロール ON' : '連動スクロール OFF');
}
syncBtn.addEventListener('click', toggleSyncScroll);

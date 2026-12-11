const tabFiles = document.getElementById('tab-files');
const tabSearch = document.getElementById('tab-search');
const sideFilterWrap = document.getElementById('side-filter-wrap');
const projSearchWrap = document.getElementById('proj-search-wrap');
const projSearchIn = document.getElementById('proj-search-in');

function setSideTab(tab) {
  appState.sideTab = tab;
  tabFiles.setAttribute('aria-selected', tab === 'files' ? 'true' : 'false');
  tabSearch.setAttribute('aria-selected', tab === 'search' ? 'true' : 'false');
  tabFiles.tabIndex = tab === 'files' ? 0 : -1;
  tabSearch.tabIndex = tab === 'search' ? 0 : -1;
  sideList.setAttribute('aria-labelledby', tab === 'files' ? 'tab-files' : 'tab-search');
  sideFilterWrap.hidden = tab !== 'files';
  projSearchWrap.hidden = tab !== 'search';
  if (tab === 'files') renderSidebar();
  else { projSearchIn.focus(); runProjectSearch(); }
}
tabFiles.addEventListener('click', () => setSideTab('files'));
tabSearch.addEventListener('click', () => setSideTab('search'));

function moveBetweenShownSideTabsWithArrowHomeEnd(e, t) {
  const tabs = [tabFiles, tabSearch].filter(x => !x.hidden);
  const i = tabs.indexOf(t);
  const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
  if (to === undefined || tabs.length < 2) return;
  e.preventDefault();
  const next = tabs[(to + tabs.length) % tabs.length];
  next.click();
  next.focus();
}
for (const t of [tabFiles, tabSearch]) {
  t.addEventListener('keydown', e => moveBetweenShownSideTabsWithArrowHomeEnd(e, t));
}

let projTm = 0;
let projSeq = 0;
async function runProjectSearch() {
  if (appState.sideTab !== 'search') return;
  const q = (projSearchIn.value || '').trim();
  const whyProjectSearchCannotRun = projectSearchCannotRunNotice(q);
  if (whyProjectSearchCannotRun) { sideList.innerHTML = whyProjectSearchCannotRun; return; }
  const seq = ++projSeq;
  let hits;
  try {
    hits = await tauriInvoke('search_in_folder', { root: appState.workspaceRoot, query: q });
  } catch (e) {
    hits = [];
    if (seq === projSeq) showToast(ui('toast.searchFailed', { error: errorText(e) }));
  }
  if (seq !== projSeq || appState.sideTab !== 'search') return;
  showProjectSearchHits(hits);
}

const sideNotice = key => `<div class="st-side-empty" data-i18n="${key}">${esc(ui(key))}</div>`;

function projectSearchCannotRunNotice(q) {
  if (!appState.workspaceRoot) return sideNotice('search.needsFolder');
  if (!q) return sideNotice('search.needsQuery');
  if (!IS_TAURI) return sideNotice('search.desktopOnly');
  return '';
}

function showProjectSearchHits(hits) {
  if (!hits.length) { sideList.innerHTML = sideNotice('search.noMatch'); return; }
  sideList.innerHTML = '';
  hits.forEach(h => sideList.appendChild(projectSearchHitButton(h)));
}

function projectSearchHitButton(h) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'st-hit';
  b.innerHTML = `<span class="st-hit-file">${esc(h.name)}:${h.line}</span><span class="st-hit-txt">${esc(h.preview)}</span>`;
  b.addEventListener('click', async () => { if (await openByPath(h.path, h.name)) jumpToLine(h.line); });
  return b;
}
projSearchIn.addEventListener('input', () => { clearTimeout(projTm); projTm = setTimeout(runProjectSearch, 120); });

function openProjectSearch() {
  bodyEl.classList.remove('no-side');
  setSideTab('search');
  projSearchIn.select();
}

function renderSidebar(files, folderName) {
  if (Array.isArray(files)) appState.workspaceFiles = files;
  if (folderName) showText(sideTitle, folderName);
  if (appState.sideTab !== 'files') return;
  const list = sidebarFilesMatchingFilter();
  if (!list.length) { sideList.innerHTML = sidebarNothingToListNotice(); return; }
  const groups = sidebarFilesByFolder(list);
  sideList.innerHTML = '';
  const showGroups = filesLieInSubfolders(groups);
  for (const [dir, items] of groups) {
    if (showGroups) sideList.appendChild(sidebarFolderHeading(dir));
    items.forEach(f => sideList.appendChild(sidebarFileButton(f, showGroups)));
  }
}

function sidebarFilesMatchingFilter() {
  const q = (sideFilter.value || '').trim().toLowerCase();
  return q ? appState.workspaceFiles.filter(f => f.name.toLowerCase().includes(q)) : appState.workspaceFiles;
}

function sidebarNothingToListNotice() {
  return sideNotice(appState.workspaceFiles.length ? 'sidebar.noMatch' : 'sidebar.noFiles');
}

function sidebarFilesByFolder(list) {
  const groups = new Map();
  list.forEach(f => {
    const idx = f.name.lastIndexOf('/');
    const dir = idx >= 0 ? f.name.slice(0, idx) : '';
    const base = idx >= 0 ? f.name.slice(idx + 1) : f.name;
    if (!groups.has(dir)) groups.set(dir, []);
    groups.get(dir).push({ ...f, base });
  });
  return groups;
}

function filesLieInSubfolders(groups) {
  return groups.size > 1 || (groups.size === 1 && !groups.has(''));
}

function sidebarFolderHeading(dir) {
  const g = document.createElement('div');
  g.className = 'st-side-group';
  if (dir) g.textContent = dir;
  else showUiText(g, 'sidebar.rootFolder');
  return g;
}

function sidebarFileButton(f, showGroups) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'st-side-item' + (f.path === appState.currentPath ? ' active' : '');
  b.title = f.path;
  b.innerHTML = `<span class="st-side-name">${esc(showGroups ? f.base : f.name)}</span>`;
  b.addEventListener('click', () => openByPath(f.path, f.name));
  return b;
}
sideFilter.addEventListener('input', () => renderSidebar());

async function confirmDiscardUnsaved(kind = 'discard') {
  if (!appState.isDirty) return true;
  if (IS_TAURI) {
    try {
      return Boolean(await tauriInvoke('confirm_discard_unsaved', { kind }));
    } catch (e) {
      showToast(ui('toast.confirmFailed', { error: errorText(e) }));
      return false;
    }
  }
  const msg = ui(kind === 'replace' ? 'confirm.replace' : 'confirm.discard');
  return typeof window.confirm === 'function' ? window.confirm(msg) : true;
}

async function applyOpenedFolder(res, { skipConfirm = false } = {}) {
  if (!res) return false;
  if (!skipConfirm && !(await confirmDiscardUnsaved('discard'))) return false;
  showOpenedFolderInSidebar(res);
  const pick = readmeOrFirstFile(res.files);
  if (pick && (await openByPath(pick.path, pick.name, { skipConfirm: true }))) return true;
  setDocument({ name: 'untitled.md', text: presetText('blank') });
  return true;
}

function showOpenedFolderInSidebar(res) {
  if (res.root) appState.workspaceRoot = res.root;
  bodyEl.classList.remove('no-side');
  sideFilter.value = '';
  setSideTab('files');
  renderSidebar(res.files, res.name);
  const opened = { name: res.name, count: res.files.length };
  showToast(res.truncated ? ui('toast.folderOpenedPartly', opened) : uiCount('toast.folderOpened', opened.count, opened));
}

function readmeOrFirstFile(files) {
  return files.find(f => /^readme\.md$/i.test(f.name)) || files[0];
}

function setDocument({ name, path, handle, text = '', dirty, toast, keepHistory, existingFile = false } = {}) {
  if (keepHistory) pushHistory(true);
  appState.docSeq++;
  appState.fileHandle = handle || null;
  ed.value = text;
  ed.selectionStart = 0;
  ed.selectionEnd = 0;
  setFileMeta(name || 'untitled.md', path || null, Boolean(dirty));
  setViewMode(viewForDocument(text, existingFile));
  recordDocumentInHistory(text, keepHistory);
  render();
  announceDocument(toast, keepHistory);
}

function recordDocumentInHistory(text, keepHistory) {
  if (keepHistory) { pushHistory(true); return; }
  resetHistory(text);
}

function announceDocument(toast, keepHistory) {
  if (!toast) return;
  showToast(keepHistory ? ui('toast.undoable', { action: toast }) : toast);
}

async function newDocument() {
  if (!(await confirmDiscardUnsaved('replace'))) return false;
  setDocument({
    name: 'untitled.md',
    path: null,
    handle: null,
    text: presetText('blank'),
    dirty: false,
    toast: ui('toast.newDocument'),
    keepHistory: true,
  });
  return true;
}

async function loadPreset(name, toast = ui('toast.template'), lang = studioLang) {
  if (!STUDIO_TEMPLATES.has(name)) return false;
  if (!(await confirmDiscardUnsaved('replace'))) return false;
  setDocument({
    name: 'untitled.md',
    path: null,
    handle: null,
    text: presetText(name, lang),
    dirty: false,
    toast,
    keepHistory: true,
  });
  return true;
}

async function openByPath(path, name, { skipConfirm = false } = {}) {
  if (!skipConfirm && !(await confirmDiscardUnsaved('discard'))) return false;
  try {
    const text = await readWorkspaceFileText(path);
    setDocument({
      name: name || path.split(/[\\/]/).pop(),
      path,
      handle: null,
      text,
      dirty: false,
      existingFile: true,
    });
    return true;
  } catch (e) {
    showToast(ui('toast.readFailed', { error: errorText(e) }));
    return false;
  }
}

async function readWorkspaceFileText(path) {
  if (IS_TAURI) return tauriInvoke('read_text_file', { path });
  if (!appState.isStudioServer) return '';
  const r = await fetch('/__api/file?path=' + encodeURIComponent(path), { headers: studioApiHeaders() });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.text();
}

function workspaceLinkTarget(href) {
  const from = appState.currentPath;
  if (!from || !appState.workspaceFiles.length) return null;
  const rel = relativeMarkdownLinkPath(href);
  if (rel === null) return null;
  const parts = pathSegmentsInsideWorkspace(from.split(/[\\/]/).slice(0, -1), rel);
  if (parts === null) return null;
  return workspaceFileAtSegments(from, parts);
}

function relativeMarkdownLinkPath(href) {
  let rel = String(href || '').split(/[?#]/)[0];
  try { rel = decodeURIComponent(rel); } catch (_) { return null; }
  if (!rel || /^[a-z][a-z0-9+.-]*:/i.test(rel) || /^[\\/]/.test(rel) || !/\.(md|markdown)$/i.test(rel)) return null;
  return rel;
}

function pathSegmentsInsideWorkspace(parts, rel) {
  for (const seg of rel.split(/[\\/]/)) {
    if (seg === '' || seg === '.') continue;
    if (seg !== '..') { parts.push(seg); continue; }
    if (parts.length <= 1) return null;
    parts.pop();
  }
  return parts;
}

function workspaceFileAtSegments(from, parts) {
  const isWindowsPath = from.includes('\\');
  const comparableWithoutCaseAndWithEitherSlash = p => (isWindowsPath ? p.replace(/\\/g, '/').toLowerCase() : p);
  const want = comparableWithoutCaseAndWithEitherSlash(parts.join(isWindowsPath ? '\\' : '/'));
  return appState.workspaceFiles.find(f => comparableWithoutCaseAndWithEitherSlash(f.path) === want) || null;
}

async function openPreviewLink(href) {
  const t = workspaceLinkTarget(href);
  return t ? openByPath(t.path, t.name) : false;
}

async function openFile() {
  closeMenus();
  if (IS_TAURI) { await pickAndOpenFileInDesktopApp(); return; }
  if (window.showOpenFilePicker) { await pickAndOpenFileInBrowser(); return; }
  document.getElementById('file-in').click();
}

async function pickAndOpenFileInDesktopApp() {
  if (!(await confirmDiscardUnsaved('discard'))) return;
  let res = null;
  try { res = await tauriInvoke('pick_open_file'); } catch (e) { showToast(ui('toast.openFailed', { error: errorText(e) })); }
  if (res) await window.__dkNative.openFile(res, { skipConfirm: true });
}

async function pickAndOpenFileInBrowser() {
  if (!(await confirmDiscardUnsaved('discard'))) return;
  try {
    const [h] = await window.showOpenFilePicker({ types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md', '.markdown'], 'text/plain': ['.txt'] } }] });
    const f = await h.getFile();
    await loadIncomingText(f.name, await f.text(), h, { skipConfirm: true });
  } catch (e) {
    if (!userClosedFilePicker(e)) showToast(ui('toast.openFailed', { error: errorText(e) }));
  }
}

async function openFolder() {
  closeMenus();
  if (IS_TAURI) { await pickAndOpenFolderInDesktopApp(); return; }
  if (appState.isStudioServer) { await listStudioServerFolderInSidebar(); return; }
  showToast(ui('unavailable.folders'));
}

async function pickAndOpenFolderInDesktopApp() {
  if (!(await confirmDiscardUnsaved('discard'))) return;
  let res = null;
  try { res = await tauriInvoke('pick_open_folder'); } catch (e) { showToast(ui('toast.openFailed', { error: errorText(e) })); }
  if (res) await applyOpenedFolder(res, { skipConfirm: true });
}

async function listStudioServerFolderInSidebar() {
  try {
    const r = await fetch('/__api/files', { headers: studioApiHeaders() });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json();
    bodyEl.classList.remove('no-side');
    renderSidebar(d.files, d.root);
  } catch (e) {
    showToast(ui('toast.listFailed', { error: errorText(e) }));
  }
}

async function saveFileAs() {
  await saveFile(true);
}

const userClosedFilePicker = e => Boolean(e && e.name === 'AbortError');

function downloadBlob(name, blob) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function saveFile(forceSaveAs = false) {
  closeMenus();
  try {
    await saveFileNow(forceSaveAs);
  } catch (e) {
    if (!userClosedFilePicker(e)) showToast(ui('toast.saveFailed', { error: errorText(e) }));
  }
}

async function saveFileNow(forceSaveAs) {
  const asNew = forceSaveAs === true;
  const saving = trackSaveOfCurrentText(ed.value);
  if (IS_TAURI) { await saveFileInDesktopApp(asNew, saving); return; }
  if (!asNew && savesInPlaceOnStudioServer()) { await saveFileOnStudioServer(saving); return; }
  if (!asNew && savesInPlaceToOpenedFileHandle()) { await saveFileToOpenedFileHandle(saving); return; }
  if (window.showSaveFilePicker) { await saveFileWithBrowserPicker(saving); return; }
  downloadBlob(appState.currentName, new Blob([saving.content], { type: 'text/markdown;charset=utf-8' }));
  saving.markCleanIfStillSameDocumentAndText();
  showToast(ui('toast.downloaded', { name: appState.currentName }));
}

function trackSaveOfCurrentText(content) {
  const startDoc = appState.docSeq;
  return {
    content,
    markCleanIfStillSameDocumentAndText: () => {
      if (appState.docSeq === startDoc && ed.value === content) markDirty(false);
    },
    showSavedFileIfStillSameDocument: (newName, newPath, newHandle) => {
      if (appState.docSeq !== startDoc) return;
      const unchanged = ed.value === content;
      if (newHandle !== undefined) appState.fileHandle = newHandle;
      setFileMeta(newName, newPath, !unchanged);
    },
  };
}

function savesInPlaceOnStudioServer() {
  return Boolean(appState.isStudioServer && appState.currentPath);
}

function savesInPlaceToOpenedFileHandle() {
  return Boolean(appState.fileHandle && appState.fileHandle.createWritable);
}

async function saveFileInDesktopApp(asNew, saving) {
  const { content } = saving;
  if (!asNew && appState.currentPath) {
    await tauriInvoke('write_text_file', { path: appState.currentPath, content });
    saving.markCleanIfStillSameDocumentAndText();
    showToast(ui('toast.saved'));
    return;
  }
  const saved = await tauriInvoke('pick_save_file', { defaultName: appState.currentName, content });
  if (!saved) return;
  saving.showSavedFileIfStillSameDocument(saved.name, saved.path, null);
  showToast(ui('toast.savedAs', { name: saved.name }));
}

async function saveFileOnStudioServer(saving) {
  const { content } = saving;
  try {
    const r = await fetch('/__api/file', {
      method: 'POST',
      headers: studioApiHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ path: appState.currentPath, content }),
    });
    if (!r.ok) { showToast(ui('toast.saveFailedHttp', { status: r.status })); return; }
    saving.markCleanIfStillSameDocumentAndText();
    showToast(ui('toast.saved'));
  } catch (e) {
    showToast(ui('toast.saveFailed', { error: errorText(e) }));
  }
}

async function saveFileToOpenedFileHandle(saving) {
  const w = await appState.fileHandle.createWritable();
  await w.write(saving.content); await w.close();
  saving.markCleanIfStillSameDocumentAndText();
  showToast(ui('toast.saved'));
}

async function saveFileWithBrowserPicker(saving) {
  const h = await window.showSaveFilePicker({ suggestedName: appState.currentName, types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md'] } }] });
  const w = await h.createWritable();
  await w.write(saving.content); await w.close();
  saving.showSavedFileIfStillSameDocument(h.name, null, h);
  showToast(ui('toast.savedAs', { name: h.name }));
}

async function exportHtml() {
  closeMenus();
  const htmlName = appState.currentName.replace(/\.(md|markdown|txt)$/i, '') + '.html';
  if (IS_TAURI) { await exportHtmlInDesktopApp(htmlName); return; }
  downloadBlob(htmlName, new Blob([appState.lastHtml], { type: 'text/html;charset=utf-8' }));
  showToast(ui('toast.exported', { name: htmlName }));
}

async function exportHtmlInDesktopApp(htmlName) {
  try {
    const saved = await tauriInvoke('pick_save_html', { defaultName: htmlName, content: appState.lastHtml });
    if (saved) showToast(ui('toast.exported', { name: saved.name }));
  } catch (e) {
    showToast(ui('toast.exportFailed', { error: errorText(e) }));
  }
}

async function loadIncomingText(name, txt, handle = null, { skipConfirm = false } = {}) {
  if (!skipConfirm && !(await confirmDiscardUnsaved('discard'))) return false;
  setDocument(markdownFileDocument(name, txt, handle));
  return true;
}

function markdownFileDocument(name, txt, handle) {
  return {
    name,
    path: null,
    handle: handle || null,
    text: txt,
    dirty: false,
    toast: ui('toast.opened', { name }),
    keepHistory: false,
    existingFile: true,
  };
}

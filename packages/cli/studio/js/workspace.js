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
  if (whyProjectSearchCannotRun) { sideList.innerHTML = unwrapMarkup(whyProjectSearchCannotRun); return; }
  const seq = ++projSeq;
  let hits;
  try {
    hits = await tauriInvoke('search_in_folder', { root: appState.workspaceRoot, query: q });
  } catch (e) {
    hits = [];
    if (seq === projSeq) showToast(uiText('toast.searchFailed', { error: errorText(e) }));
  }
  if (seq !== projSeq || appState.sideTab !== 'search') return;
  showProjectSearchHits(hits);
}

const sideNotice = key => html`<div class="st-side-empty" data-i18n="${key}">${uiText(key)}</div>`;

function projectSearchCannotRunNotice(q) {
  if (!appState.workspaceRoot) return sideNotice('search.needsFolder');
  if (!q) return sideNotice('search.needsQuery');
  if (!IS_TAURI) return sideNotice('search.desktopOnly');
  return '';
}

function showProjectSearchHits(hits) {
  if (!hits.length) { sideList.innerHTML = unwrapMarkup(sideNotice('search.noMatch')); return; }
  sideList.innerHTML = '';
  hits.forEach(h => sideList.appendChild(projectSearchHitButton(h)));
}

function projectSearchHitButton(h) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'st-hit';
  b.innerHTML = unwrapMarkup(html`<span class="st-hit-file">${h.name}:${h.line}</span><span class="st-hit-txt">${h.preview}</span>`);
  b.addEventListener('click', async () => { if (await openByPath(h.path, h.name)) jumpToLine(h.line); });
  return b;
}
projSearchIn.addEventListener('input', () => { clearTimeout(projTm); projTm = setTimeout(runProjectSearch, 120); });

function openProjectSearch() {
  bodyEl.classList.remove('no-side');
  setSideTab('search');
  projSearchIn.select();
}

const SIDEBAR_ICON_SVG = (cls, name, paths) => html`<svg class="${cls}" data-icon="${name}" viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${paths.map(d => html`<path d="${d}"/>`)}</svg>`;
const SIDEBAR_ICONS = {
  chevron: SIDEBAR_ICON_SVG('st-side-chevron', 'chevron', ['M6 4l4 4-4 4']),
  folderClosed: SIDEBAR_ICON_SVG('st-side-icon', 'folder-closed', ['M2 4.5A1.5 1.5 0 013.5 3h2.8l1.4 1.5h4.8A1.5 1.5 0 0114 6v5.5a1.5 1.5 0 01-1.5 1.5h-9A1.5 1.5 0 012 11.5v-7z']),
  folderOpen: SIDEBAR_ICON_SVG('st-side-icon', 'folder-open', ['M2 11.5v-7A1.5 1.5 0 013.5 3h2.8l1.4 1.5h4.3A1.5 1.5 0 0113.5 6v1.5', 'M2 11.5l1.6-3.4A1.5 1.5 0 015 7.5h8.7a.8.8 0 01.7 1.1l-1.3 3.3a1.5 1.5 0 01-1.4 1.1H3.5A1.5 1.5 0 012 11.5z']),
  file: SIDEBAR_ICON_SVG('st-side-icon', 'file', ['M4.5 2h4.3L12.5 5.7v6.8a1.5 1.5 0 01-1.5 1.5H4.5A1.5 1.5 0 013 12.5v-9A1.5 1.5 0 014.5 2z', 'M8.5 2v3.5H12', 'M5.5 8.5h4.5M5.5 11h3']),
};

let sidebarOpenFolders = new Set();

function renderSidebar(files, folderName) {
  if (Array.isArray(files)) startSidebarWithTheOpenFileFolderShown(files);
  if (folderName) showText(sideTitle, folderName);
  if (appState.sideTab !== 'files') return;
  const list = sidebarFilesMatchingFilter();
  if (!list.length) { sideList.innerHTML = unwrapMarkup(sidebarNothingToListNotice()); return; }
  sideList.innerHTML = '';
  appendSidebarRows(sideList, sidebarTree(list), 0);
}

function startSidebarWithTheOpenFileFolderShown(files) {
  appState.workspaceFiles = files;
  sidebarOpenFolders = new Set(sidebarFoldersHoldingTheOpenFile());
}

function sidebarFoldersHoldingTheOpenFile() {
  const open = appState.workspaceFiles.find(f => Boolean(appState.currentPath) && f.path === appState.currentPath);
  return open ? sidebarFoldersAbove(open.name) : [];
}

function sidebarFoldersAbove(name) {
  const parts = name.split('/').slice(0, -1);
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
}

function revealOpenFileInSidebar() {
  const closed = sidebarFoldersHoldingTheOpenFile().filter(dir => !sidebarOpenFolders.has(dir));
  if (!closed.length) return;
  closed.forEach(dir => sidebarOpenFolders.add(dir));
  renderSidebar();
}

const sidebarFilterQuery = () => (sideFilter.value || '').trim().toLowerCase();

function sidebarFilesMatchingFilter() {
  const q = sidebarFilterQuery();
  return q ? appState.workspaceFiles.filter(f => f.name.toLowerCase().includes(q)) : appState.workspaceFiles;
}

function sidebarNothingToListNotice() {
  return sideNotice(appState.workspaceFiles.length ? 'sidebar.noMatch' : 'sidebar.noFiles');
}

const sidebarFolder = (dir, name) => ({ dir, name, folders: new Map(), files: [], count: 0 });

function sidebarTree(list) {
  const root = sidebarFolder('', '');
  list.forEach(f => placeInSidebarTree(root, f));
  return root;
}

function placeInSidebarTree(root, f) {
  const parts = f.name.split('/');
  const base = parts.pop();
  const folder = parts.reduce(sidebarSubfolder, root);
  folder.files.push({ ...f, base });
}

function sidebarSubfolder(parent, name) {
  const dir = parent.dir ? `${parent.dir}/${name}` : name;
  if (!parent.folders.has(name)) parent.folders.set(name, sidebarFolder(dir, name));
  const folder = parent.folders.get(name);
  folder.count++;
  return folder;
}

function appendSidebarRows(parent, folder, depth) {
  folder.folders.forEach(sub => appendSidebarFolder(parent, sub, depth));
  folder.files.forEach(f => parent.appendChild(sidebarFileButton(f, depth)));
}

function appendSidebarFolder(parent, folder, depth) {
  const group = document.createElement('div');
  group.className = 'st-side-children';
  parent.appendChild(sidebarFolderButton(folder, depth, group));
  parent.appendChild(group);
  appendSidebarRows(group, folder, depth + 1);
}

function sidebarFolderButton(folder, depth, group) {
  const b = sidebarRowButton('st-side-folder', depth, folder.dir);
  b.setAttribute('aria-label', uiCount('sidebar.folder', folder.count, { name: folder.name }));
  const show = open => showSidebarFolder(b, group, folder, open);
  show(sidebarOpenFolders.has(folder.dir));
  b.addEventListener('click', () => show(toggleSidebarFolder(folder.dir)));
  b.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    show(toggleSidebarFolder(folder.dir));
  });
  return b;
}

function toggleSidebarFolder(dir) {
  if (sidebarOpenFolders.delete(dir)) return false;
  sidebarOpenFolders.add(dir);
  return true;
}

function showSidebarFolder(b, group, folder, open) {
  b.setAttribute('aria-expanded', open ? 'true' : 'false');
  b.innerHTML = unwrapMarkup(html`${SIDEBAR_ICONS.chevron}${open ? SIDEBAR_ICONS.folderOpen : SIDEBAR_ICONS.folderClosed}<span class="st-side-name">${folder.name}</span><span class="st-side-count">${folder.count}</span>`);
  group.hidden = !open;
}

function sidebarRowButton(className, depth, title) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.title = title;
  b.style.setProperty('--depth', String(depth));
  return b;
}

function sidebarFileButton(f, depth) {
  const b = sidebarRowButton('st-side-item' + (f.path === appState.currentPath ? ' active' : ''), depth, f.path);
  b.innerHTML = unwrapMarkup(html`${SIDEBAR_ICONS.file}<span class="st-side-name">${f.base || f.name}</span>`);
  b.addEventListener('click', () => openByPath(f.path, f.name));
  return b;
}

function openSidebarFoldersHoldingAMatch() {
  if (!sidebarFilterQuery()) return;
  sidebarFilesMatchingFilter().forEach(f => sidebarFoldersAbove(f.name).forEach(dir => sidebarOpenFolders.add(dir)));
}

sideFilter.addEventListener('input', () => {
  openSidebarFoldersHoldingAMatch();
  renderSidebar();
});

async function confirmDiscardUnsaved(kind = 'discard') {
  if (!appState.isDirty) return true;
  if (IS_TAURI) {
    try {
      return Boolean(await tauriInvoke('confirm_discard_unsaved', { kind }));
    } catch (e) {
      showToast(uiText('toast.confirmFailed', { error: errorText(e) }));
      return false;
    }
  }
  const msg = uiText(kind === 'replace' ? 'confirm.replace' : 'confirm.discard');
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
  showToast(res.truncated ? uiText('toast.folderOpenedPartly', opened) : uiCount('toast.folderOpened', opened.count, opened));
}

function readmeOrFirstFile(files) {
  return files.find(f => /^readme\.md$/i.test(f.name)) || files[0];
}

function setDocument({ name, path, handle, text = '', dirty, toast, keepHistory, existingFile = false } = {}) {
  if (keepHistory) pushHistory(true);
  appState.docSeq++;
  appState.fileHandle = handle || null;
  editor.value = text;
  editor.selectionStart = 0;
  editor.selectionEnd = 0;
  setFileMeta(name || 'untitled.md', path || null, Boolean(dirty));
  revealOpenFileInSidebar();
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
  showToast(keepHistory ? uiText('toast.undoable', { action: toast }) : toast);
}

async function newDocument() {
  if (!(await confirmDiscardUnsaved('replace'))) return false;
  setDocument({
    name: 'untitled.md',
    path: null,
    handle: null,
    text: presetText('blank'),
    dirty: false,
    toast: uiText('toast.newDocument'),
    keepHistory: true,
  });
  return true;
}

async function loadPreset(name, toast = uiText('toast.template'), lang = studioLang) {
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
    showToast(uiText('toast.readFailed', { error: errorText(e) }));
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
  try { res = await tauriInvoke('pick_open_file'); } catch (e) { showToast(uiText('toast.openFailed', { error: errorText(e) })); }
  if (res) await window.__dkNative.openFile(res, { skipConfirm: true });
}

async function pickAndOpenFileInBrowser() {
  if (!(await confirmDiscardUnsaved('discard'))) return;
  try {
    const [h] = await window.showOpenFilePicker({ types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md', '.markdown'], 'text/plain': ['.txt'] } }] });
    const f = await h.getFile();
    await loadIncomingText(f.name, await f.text(), h, { skipConfirm: true });
  } catch (e) {
    if (!userClosedFilePicker(e)) showToast(uiText('toast.openFailed', { error: errorText(e) }));
  }
}

async function openFolder() {
  closeMenus();
  if (IS_TAURI) { await pickAndOpenFolderInDesktopApp(); return; }
  if (appState.isStudioServer) { await listStudioServerFolderInSidebar(); return; }
  showToast(uiText('unavailable.folders'));
}

async function pickAndOpenFolderInDesktopApp() {
  if (!(await confirmDiscardUnsaved('discard'))) return;
  let res = null;
  try { res = await tauriInvoke('pick_open_folder'); } catch (e) { showToast(uiText('toast.openFailed', { error: errorText(e) })); }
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
    showToast(uiText('toast.listFailed', { error: errorText(e) }));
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
    if (!userClosedFilePicker(e)) showToast(uiText('toast.saveFailed', { error: errorText(e) }));
  }
}

async function saveFileNow(forceSaveAs) {
  const asNew = forceSaveAs === true;
  const saving = trackSaveOfCurrentText(editor.value);
  if (IS_TAURI) { await saveFileInDesktopApp(asNew, saving); return; }
  if (!asNew && savesInPlaceOnStudioServer()) { await saveFileOnStudioServer(saving); return; }
  if (!asNew && savesInPlaceToOpenedFileHandle()) { await saveFileToOpenedFileHandle(saving); return; }
  if (window.showSaveFilePicker) { await saveFileWithBrowserPicker(saving); return; }
  downloadBlob(appState.currentName, new Blob([saving.content], { type: 'text/markdown;charset=utf-8' }));
  saving.markCleanIfStillSameDocumentAndText();
  showToast(uiText('toast.downloaded', { name: appState.currentName }));
}

function trackSaveOfCurrentText(content) {
  const startDoc = appState.docSeq;
  return {
    content,
    markCleanIfStillSameDocumentAndText: () => {
      if (appState.docSeq === startDoc && editor.value === content) markDirty(false);
    },
    showSavedFileIfStillSameDocument: (newName, newPath, newHandle) => {
      if (appState.docSeq !== startDoc) return;
      const unchanged = editor.value === content;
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
    showToast(uiText('toast.saved'));
    return;
  }
  const saved = await tauriInvoke('pick_save_file', { defaultName: appState.currentName, content });
  if (!saved) return;
  saving.showSavedFileIfStillSameDocument(saved.name, saved.path, null);
  showToast(uiText('toast.savedAs', { name: saved.name }));
}

async function saveFileOnStudioServer(saving) {
  const { content } = saving;
  try {
    const r = await fetch('/__api/file', {
      method: 'POST',
      headers: studioApiHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ path: appState.currentPath, content }),
    });
    if (!r.ok) { showToast(uiText('toast.saveFailedHttp', { status: r.status })); return; }
    saving.markCleanIfStillSameDocumentAndText();
    showToast(uiText('toast.saved'));
  } catch (e) {
    showToast(uiText('toast.saveFailed', { error: errorText(e) }));
  }
}

async function saveFileToOpenedFileHandle(saving) {
  const w = await appState.fileHandle.createWritable();
  await w.write(saving.content); await w.close();
  saving.markCleanIfStillSameDocumentAndText();
  showToast(uiText('toast.saved'));
}

async function saveFileWithBrowserPicker(saving) {
  const h = await window.showSaveFilePicker({ suggestedName: appState.currentName, types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md'] } }] });
  const w = await h.createWritable();
  await w.write(saving.content); await w.close();
  saving.showSavedFileIfStillSameDocument(h.name, null, h);
  showToast(uiText('toast.savedAs', { name: h.name }));
}

async function exportHtml() {
  closeMenus();
  const htmlName = appState.currentName.replace(/\.(md|markdown|txt)$/i, '') + '.html';
  if (IS_TAURI) { await exportHtmlInDesktopApp(htmlName); return; }
  downloadBlob(htmlName, new Blob([appState.lastHtml], { type: 'text/html;charset=utf-8' }));
  showToast(uiText('toast.exported', { name: htmlName }));
}

async function exportHtmlInDesktopApp(htmlName) {
  try {
    const saved = await tauriInvoke('pick_save_html', { defaultName: htmlName, content: appState.lastHtml });
    if (saved) showToast(uiText('toast.exported', { name: saved.name }));
  } catch (e) {
    showToast(uiText('toast.exportFailed', { error: errorText(e) }));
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
    toast: uiText('toast.opened', { name }),
    keepHistory: false,
    existingFile: true,
  };
}

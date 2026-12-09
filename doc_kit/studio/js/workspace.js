// Grouped Workspace Sidebar, Project Search (⇧⌘F), and File/Folder I/O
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
// ← → Home End move between the tabs that this host shows
for (const t of [tabFiles, tabSearch]) {
  t.addEventListener('keydown', e => {
    const tabs = [tabFiles, tabSearch].filter(x => !x.hidden);
    const i = tabs.indexOf(t);
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined || tabs.length < 2) return;
    e.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length];
    next.click();
    next.focus();
  });
}

let projTm = 0;
let projSeq = 0; // the newest search owns the list; answers to older queries are dropped
async function runProjectSearch() {
  if (appState.sideTab !== 'search') return;
  const q = (projSearchIn.value || '').trim();
  if (!appState.workspaceRoot) {
    sideList.innerHTML = '<div class="st-side-empty">フォルダを開くとプロジェクト全体を横断検索できます。</div>';
    return;
  }
  if (!q) {
    sideList.innerHTML = '<div class="st-side-empty">キーワードを入力するとプロジェクト内の全 .md を検索します。</div>';
    return;
  }
  if (!IS_TAURI) {
    sideList.innerHTML = '<div class="st-side-empty">プロジェクト横断検索はデスクトップ版で利用できます。</div>';
    return;
  }
  const seq = ++projSeq;
  let hits;
  try {
    hits = await tauriInvoke('search_in_folder', { root: appState.workspaceRoot, query: q });
  } catch (e) {
    hits = [];
    if (seq === projSeq) showToast('検索に失敗しました: ' + errorText(e));
  }
  if (seq !== projSeq || appState.sideTab !== 'search') return;
  if (!hits.length) { sideList.innerHTML = '<div class="st-side-empty">一致する箇所がありません</div>'; return; }
  sideList.innerHTML = '';
  hits.forEach(h => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'st-hit';
    b.innerHTML = `<span class="st-hit-file">${esc(h.name)}:${h.line}</span><span class="st-hit-txt">${esc(h.preview)}</span>`;
    b.addEventListener('click', async () => { if (await openByPath(h.path, h.name)) jumpToLine(h.line); });
    sideList.appendChild(b);
  });
}
projSearchIn.addEventListener('input', () => { clearTimeout(projTm); projTm = setTimeout(runProjectSearch, 120); });

function openProjectSearch() {
  bodyEl.classList.remove('no-side');
  setSideTab('search');
  projSearchIn.select();
}

function renderSidebar(files, folderName) {
  if (Array.isArray(files)) appState.workspaceFiles = files;
  if (folderName) sideTitle.textContent = folderName;
  if (appState.sideTab !== 'files') return;
  const q = (sideFilter.value || '').trim().toLowerCase();
  const list = q ? appState.workspaceFiles.filter(f => f.name.toLowerCase().includes(q)) : appState.workspaceFiles;
  if (!list.length) {
    sideList.innerHTML = `<div class="st-side-empty">${appState.workspaceFiles.length ? '一致するファイルがありません' : '.md ファイルが見つかりませんでした'}</div>`;
    return;
  }
  const groups = new Map();
  list.forEach(f => {
    const idx = f.name.lastIndexOf('/');
    const dir = idx >= 0 ? f.name.slice(0, idx) : '';
    const base = idx >= 0 ? f.name.slice(idx + 1) : f.name;
    if (!groups.has(dir)) groups.set(dir, []);
    groups.get(dir).push({ ...f, base });
  });
  sideList.innerHTML = '';
  const showGroups = groups.size > 1 || (groups.size === 1 && !groups.has(''));
  for (const [dir, items] of groups) {
    if (showGroups) {
      const g = document.createElement('div');
      g.className = 'st-side-group';
      g.textContent = dir || 'ROOT';
      sideList.appendChild(g);
    }
    items.forEach(f => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'st-side-item' + (f.path === appState.currentPath ? ' active' : '');
      b.title = f.path;
      b.innerHTML = `<span class="st-side-name">${esc(showGroups ? f.base : f.name)}</span>`;
      b.addEventListener('click', () => openByPath(f.path, f.name));
      sideList.appendChild(b);
    });
  }
}
sideFilter.addEventListener('input', () => renderSidebar());

async function confirmDiscardUnsaved(kind = 'discard') {
  if (!appState.isDirty) return true;
  if (IS_TAURI) {
    try {
      return Boolean(await tauriInvoke('confirm_discard_unsaved', { kind }));
    } catch (e) {
      showToast('未保存の変更を確認できませんでした: ' + errorText(e));
      return false;
    }
  }
  const msg = kind === 'replace'
    ? '未保存の変更があります。現在の内容を置き換えますか？'
    : '未保存の変更があります。破棄して続けますか？';
  return typeof window.confirm === 'function' ? window.confirm(msg) : true;
}

async function applyOpenedFolder(res, { skipConfirm = false } = {}) {
  if (!res) return false;
  if (!skipConfirm && !(await confirmDiscardUnsaved('discard'))) return false;
  if (res.root) appState.workspaceRoot = res.root;
  bodyEl.classList.remove('no-side');
  sideFilter.value = '';
  setSideTab('files');
  renderSidebar(res.files, res.name);
  const more = res.truncated ? '。多すぎるため一部だけ表示しています' : '';
  showToast(`📁 ${res.name}（${res.files.length} 件の .md${more}）を開きました`);
  const pick = res.files.find(f => /^readme\.md$/i.test(f.name)) || res.files[0];
  if (pick && (await openByPath(pick.path, pick.name, { skipConfirm: true }))) return true;
  // The document on screen belonged to the workspace just replaced (its grant is gone)
  setDocument({ name: 'untitled.md', text: PRESETS.blank });
  return true;
}

function setDocument({ name = 'untitled.md', path = null, handle = null, text = '', dirty = false, toast = '', keepHistory = false } = {}) {
  if (keepHistory) pushHistory(true);
  appState.docSeq++;
  appState.fileHandle = handle || null;
  ed.value = text;
  ed.selectionStart = 0;
  ed.selectionEnd = 0;
  setFileMeta(name || 'untitled.md', path || null, Boolean(dirty));
  if (keepHistory) pushHistory(true);
  else resetHistory(text);
  render();
  if (toast) showToast(keepHistory ? toast + '（⌘Z で元に戻せます）' : toast);
}

async function newDocument() {
  if (!(await confirmDiscardUnsaved('replace'))) return false;
  setDocument({
    name: 'untitled.md',
    path: null,
    handle: null,
    text: PRESETS.blank,
    dirty: false,
    toast: '新規ドキュメントを作成しました',
    keepHistory: true,
  });
  return true;
}

async function loadPreset(key, toast = 'テンプレートを読み込みました') {
  if (!Object.prototype.hasOwnProperty.call(PRESETS, key)) return false;
  if (!(await confirmDiscardUnsaved('replace'))) return false;
  setDocument({
    name: 'untitled.md',
    path: null,
    handle: null,
    text: PRESETS[key],
    dirty: false,
    toast,
    keepHistory: true,
  });
  return true;
}

async function openByPath(path, name, { skipConfirm = false } = {}) {
  if (!skipConfirm && !(await confirmDiscardUnsaved('discard'))) return false;
  try {
    let text = '';
    if (IS_TAURI) text = await tauriInvoke('read_text_file', { path });
    else if (appState.isStudioServer) {
      const r = await fetch('/__api/file?path=' + encodeURIComponent(path), { headers: studioApiHeaders() });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      text = await r.text();
    }
    setDocument({
      name: name || path.split(/[\\/]/).pop(),
      path,
      handle: null,
      text,
      dirty: false,
    });
    return true;
  } catch (e) {
    showToast('読み込みに失敗しました: ' + errorText(e));
    return false;
  }
}

// A relative link in the preview to a Markdown file of the open workspace opens it in Studio. Only
// files the workspace listing holds can be the target, so a link never reaches past the workspace
// (and the desktop app checks every read against the folder the user opened anyway).
function workspaceLinkTarget(href) {
  const from = appState.currentPath;
  if (!from || !appState.workspaceFiles.length) return null;
  let rel = String(href || '').split(/[?#]/)[0];
  try { rel = decodeURIComponent(rel); } catch (_) { return null; }
  if (!rel || /^[a-z][a-z0-9+.-]*:/i.test(rel) || /^[\\/]/.test(rel) || !/\.(md|markdown)$/i.test(rel)) return null;
  const parts = from.split(/[\\/]/).slice(0, -1);
  for (const seg of rel.split(/[\\/]/)) {
    if (seg === '' || seg === '.') continue;
    if (seg !== '..') parts.push(seg);
    else if (parts.length > 1) parts.pop();
    else return null;
  }
  // Windows paths compare without case and with either slash
  const windows = from.includes('\\');
  const key = p => (windows ? p.replace(/\\/g, '/').toLowerCase() : p);
  const want = key(parts.join(windows ? '\\' : '/'));
  return appState.workspaceFiles.find(f => key(f.path) === want) || null;
}

async function openPreviewLink(href) {
  const t = workspaceLinkTarget(href);
  return t ? openByPath(t.path, t.name) : false;
}

async function openFile() {
  closeMenus();
  if (IS_TAURI) {
    if (!(await confirmDiscardUnsaved('discard'))) return;
    let res = null;
    try { res = await tauriInvoke('pick_open_file'); } catch (e) { showToast('開けませんでした: ' + errorText(e)); }
    if (res) await window.__dkNative.openFile(res, { skipConfirm: true });
    return;
  }
  if (window.showOpenFilePicker) {
    if (!(await confirmDiscardUnsaved('discard'))) return;
    try {
      const [h] = await window.showOpenFilePicker({ types: [{ description: 'Markdown / Confluence', accept: { 'text/markdown': ['.md', '.markdown'], 'text/plain': ['.txt'], 'text/html': ['.html', '.htm', '.xml'] } }] });
      const f = await h.getFile();
      await loadIncomingText(f.name, await f.text(), h, { skipConfirm: true });
    } catch (e) {
      if (!isPickerCancel(e)) showToast('開けませんでした: ' + errorText(e));
    }
    return;
  }
  document.getElementById('file-in').click();
}

async function openFolder() {
  closeMenus();
  if (IS_TAURI) {
    if (!(await confirmDiscardUnsaved('discard'))) return;
    let res = null;
    try { res = await tauriInvoke('pick_open_folder'); } catch (e) { showToast('開けませんでした: ' + errorText(e)); }
    if (res) await applyOpenedFolder(res, { skipConfirm: true });
    return;
  }
  if (appState.isStudioServer) {
    try {
      const r = await fetch('/__api/files', { headers: studioApiHeaders() });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      bodyEl.classList.remove('no-side');
      renderSidebar(d.files, d.root);
    } catch (e) {
      showToast('フォルダ一覧の取得に失敗しました: ' + errorText(e));
    }
    return;
  }
  showToast('フォルダ一覧は Tauri デスクトップ版または dockit studio で利用できます');
}

async function saveFileAs() {
  await saveFile(true);
}

// A file picker the user closed is not a failure
const isPickerCancel = e => Boolean(e && e.name === 'AbortError');

// Save or export by download; the object URL is freed once the browser has taken the file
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
    if (!isPickerCancel(e)) showToast('保存に失敗しました: ' + errorText(e));
  }
}

async function saveFileNow(forceSaveAs) {
  const asNew = forceSaveAs === true;
  const content = ed.value;
  const startDoc = appState.docSeq;
  const clearDirtyIfSame = () => {
    if (appState.docSeq === startDoc && ed.value === content) markDirty(false);
  };
  const applySavedMeta = (newName, newPath, newHandle) => {
    if (appState.docSeq !== startDoc) return;
    const unchanged = ed.value === content;
    if (newHandle !== undefined) appState.fileHandle = newHandle;
    setFileMeta(newName, newPath, !unchanged);
  };
  if (IS_TAURI) {
    if (!asNew && appState.currentPath) {
      await tauriInvoke('write_text_file', { path: appState.currentPath, content });
      clearDirtyIfSame();
      showToast('保存しました ✓');
    } else {
      const saved = await tauriInvoke('pick_save_file', { defaultName: appState.currentName, content });
      if (saved) {
        applySavedMeta(saved.name, saved.path, null);
        showToast(saved.name + ' に保存しました ✓');
      }
    }
    return;
  }
  if (!asNew && appState.isStudioServer && appState.currentPath) {
    try {
      const r = await fetch('/__api/file', {
        method: 'POST',
        headers: studioApiHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ path: appState.currentPath, content }),
      });
      if (r.ok) { clearDirtyIfSame(); showToast('保存しました ✓'); }
      else showToast('保存に失敗しました (HTTP ' + r.status + ')');
    } catch (e) {
      showToast('保存に失敗しました: ' + errorText(e));
    }
    return;
  }
  if (!asNew && appState.fileHandle && appState.fileHandle.createWritable) {
    const w = await appState.fileHandle.createWritable();
    await w.write(content); await w.close();
    clearDirtyIfSame(); showToast('保存しました ✓'); return;
  }
  if (window.showSaveFilePicker) {
    const h = await window.showSaveFilePicker({ suggestedName: appState.currentName, types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md'] } }] });
    const w = await h.createWritable();
    await w.write(content); await w.close();
    applySavedMeta(h.name, null, h); showToast(h.name + ' に保存しました ✓'); return;
  }
  downloadBlob(appState.currentName, new Blob([content], { type: 'text/markdown;charset=utf-8' }));
  clearDirtyIfSame();
  showToast(appState.currentName + ' をダウンロードしました');
}

async function exportHtml() {
  closeMenus();
  const htmlName = appState.currentName.replace(/\.(md|markdown|txt)$/i, '') + '.html';
  if (IS_TAURI) {
    try {
      const saved = await tauriInvoke('pick_save_html', { defaultName: htmlName, content: appState.lastHtml });
      if (saved) showToast(saved.name + ' を出力しました ✓');
    } catch (e) {
      showToast('書き出しに失敗しました: ' + errorText(e));
    }
    return;
  }
  downloadBlob(htmlName, new Blob([appState.lastHtml], { type: 'text/html;charset=utf-8' }));
  showToast(htmlName + ' を出力しました ✓');
}

async function loadIncomingText(name, txt, handle = null, { skipConfirm = false } = {}) {
  const isCf = /\.(html|htm|xml)$/i.test(name) || txt.includes('<ac:structured-macro');
  if (!skipConfirm && !(await confirmDiscardUnsaved(isCf ? 'replace' : 'discard'))) return false;
  if (isCf) {
    setDocument({
      name: name.replace(/\.(html|htm|xml)$/i, '.md'),
      path: null,
      handle: null,
      text: fromConfluence(txt),
      dirty: true,
      toast: 'Confluence を Markdown に変換しました',
      keepHistory: true,
    });
  } else {
    setDocument({
      name,
      path: null,
      handle: handle || null,
      text: txt,
      dirty: false,
      toast: name + ' を開きました',
      keepHistory: false,
    });
  }
  return true;
}

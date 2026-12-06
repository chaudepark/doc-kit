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
  sideFilterWrap.hidden = tab !== 'files';
  projSearchWrap.hidden = tab !== 'search';
  if (tab === 'files') renderSidebar();
  else { projSearchIn.focus(); runProjectSearch(); }
}
tabFiles.addEventListener('click', () => setSideTab('files'));
tabSearch.addEventListener('click', () => setSideTab('search'));

let projTm = 0;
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
  const hits = await tauriInvoke('search_in_folder', { root: appState.workspaceRoot, query: q });
  if (!hits.length) { sideList.innerHTML = '<div class="st-side-empty">一致する箇所がありません</div>'; return; }
  sideList.innerHTML = '';
  hits.forEach(h => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'st-hit';
    b.innerHTML = `<span class="st-hit-file">${esc(h.name)}:${h.line}</span><span class="st-hit-txt">${esc(h.preview)}</span>`;
    b.addEventListener('click', async () => { await openByPath(h.path, h.name); jumpToLine(h.line); });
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

async function applyOpenedFolder(res) {
  if (!res) return;
  if (res.root) appState.workspaceRoot = res.root;
  bodyEl.classList.remove('no-side');
  sideFilter.value = '';
  setSideTab('files');
  renderSidebar(res.files, res.name);
  showToast(`📁 ${res.name}（${res.files.length} 件の .md）を開きました`);
  if (res.files.length) {
    const pick = res.files.find(f => /^readme\.md$/i.test(f.name)) || res.files[0];
    await openByPath(pick.path, pick.name);
  }
}

function setDocument({ name = 'untitled.md', path = null, handle = null, text = '', dirty = false, toast = '', keepHistory = false } = {}) {
  if (keepHistory) pushHistory(true);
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

function newDocument() {
  setDocument({
    name: 'untitled.md',
    path: null,
    handle: null,
    text: PRESETS.blank,
    dirty: false,
    toast: '新規ドキュメントを作成しました',
    keepHistory: true,
  });
}

function loadPreset(key, toast = 'テンプレートを読み込みました') {
  if (!Object.prototype.hasOwnProperty.call(PRESETS, key)) return;
  setDocument({
    name: 'untitled.md',
    path: null,
    handle: null,
    text: PRESETS[key],
    dirty: false,
    toast,
    keepHistory: true,
  });
}

async function openByPath(path, name) {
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
  } catch (e) {
    showToast('読み込みに失敗しました: ' + e);
  }
}

async function openFile() {
  closeMenus();
  if (IS_TAURI) {
    const res = await tauriInvoke('pick_open_file');
    if (res) window.__dkNative.openFile(res);
    return;
  }
  if (window.showOpenFilePicker) {
    try {
      const [h] = await window.showOpenFilePicker({ types: [{ description: 'Markdown / Confluence', accept: { 'text/markdown': ['.md', '.markdown'], 'text/plain': ['.txt'], 'text/html': ['.html', '.htm', '.xml'] } }] });
      const f = await h.getFile();
      loadIncomingText(f.name, await f.text(), h);
      return;
    } catch (_) { return; }
  }
  document.getElementById('file-in').click();
}

async function openFolder() {
  closeMenus();
  if (IS_TAURI) {
    const res = await tauriInvoke('pick_open_folder');
    if (res) await applyOpenedFolder(res);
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
      showToast('フォルダ一覧の取得に失敗しました: ' + e);
    }
    return;
  }
  showToast('フォルダ一覧は Tauri デスクトップ版または dockit studio で利用できます');
}

async function saveFileAs() {
  await saveFile(true);
}

async function saveFile(forceSaveAs = false) {
  closeMenus();
  const asNew = forceSaveAs === true;
  const content = ed.value;
  if (IS_TAURI) {
    if (!asNew && appState.currentPath) {
      await tauriInvoke('write_text_file', { path: appState.currentPath, content });
      markDirty(false);
      showToast('保存しました ✓');
    } else {
      const saved = await tauriInvoke('pick_save_file', { defaultName: appState.currentName, content });
      if (saved) {
        appState.fileHandle = null;
        setFileMeta(saved.name, saved.path, false);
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
      if (r.ok) { markDirty(false); showToast('保存しました ✓'); }
      else showToast('保存に失敗しました (HTTP ' + r.status + ')');
    } catch (e) {
      showToast('保存に失敗しました: ' + e);
    }
    return;
  }
  if (!asNew && appState.fileHandle && appState.fileHandle.createWritable) {
    const w = await appState.fileHandle.createWritable();
    await w.write(content); await w.close();
    markDirty(false); showToast('保存しました ✓'); return;
  }
  if (window.showSaveFilePicker) {
    try {
      const h = await window.showSaveFilePicker({ suggestedName: appState.currentName, types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md'] } }] });
      const w = await h.createWritable();
      await w.write(content); await w.close();
      appState.fileHandle = h;
      setFileMeta(h.name, null, false); showToast(h.name + ' に保存しました ✓'); return;
    } catch (_) { return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
  a.download = appState.currentName;
  a.click();
  markDirty(false);
  showToast(appState.currentName + ' をダウンロードしました');
}

async function exportHtml() {
  closeMenus();
  const htmlName = appState.currentName.replace(/\.(md|markdown|txt)$/i, '') + '.html';
  if (IS_TAURI) {
    const saved = await tauriInvoke('pick_save_html', { defaultName: htmlName, content: appState.lastHtml });
    if (saved) showToast(saved.name + ' を出力しました ✓');
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([appState.lastHtml], { type: 'text/html;charset=utf-8' }));
  a.download = htmlName;
  a.click();
  showToast(htmlName + ' を出力しました ✓');
}

function loadIncomingText(name, txt, handle = null) {
  if (/\.(html|htm|xml)$/i.test(name) || txt.includes('<ac:structured-macro')) {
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
}

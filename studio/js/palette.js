// Snippets, Notion-style Slash Commands (/), Popover Menus, and Command Palette (⌘K)
const SNIPPETS = {
  h2: ['\n## ', '見出し', '\n'],
  bold: ['**', '重要な言葉', '**'],
  mark: ['==', 'ハイライト', '=='],
  code: ['`', 'code', '`'],
  ruby: ['{', '漢字', '|ふりがな}'],
  kbd: ['[[', '⌘', ']]'],
  tldr: ['\n:::tldr 3行まとめ\n- **要点 1** --- ', '結論を1文で書く', '\n- **要点 2** --- 次のポイント\n:::\n'],
  analogy: ['\n:::analogy たとえるなら「身近な例」\n', '抽象的な仕組みを日常の例にたとえて説明します。', '\n:::\n'],
  steps: ['\n:::steps\n1. **手順 1** --- ', 'まず行う操作', '\n2. **手順 2** --- 次の操作\n:::\n'],
  flow: ['\n:::flow 処理の流れ\n', '入力 -> *doc-kit* -> 出力', '\n:::\n'],
  check: ['\n- [ ] ', '確認する項目 1', '\n- [ ] 確認する項目 2\n'],
  deep: ['\n:::deep くわしい仕様\n', '細かい仕様やコマンドをここに書きます。', '\n:::\n'],
  warn: ['\n:::warn 注意\n', '気をつけるポイントを書きます。', '\n:::\n'],
  info: ['\n:::info 補足\n', '知っておくと役立つ補足情報を書きます。', '\n:::\n'],
  ba: ['\n:::ba いま | こうなる\n', '変更前のやり方', '\n\n---\n\n改善後のやり方\n:::\n'],
  glossary: ['\n:::glossary\n- ', '用語名 | 別名: 専門知識がなくてもわかるやさしい説明。', '\n:::\n'],
};

const SLASH_ITEMS = [
  { key: 'tldr', name: '3行まとめ', sub: ':::tldr', kw: 'tldr summary 要約 まとめ' },
  { key: 'flow', name: '自動 SVG フロー図', sub: ':::flow', kw: 'flow diagram フロー 図' },
  { key: 'check', name: '永続チェックリスト', sub: '- [ ]', kw: 'check todo task チェック タスク' },
  { key: 'steps', name: '番号付き手順', sub: ':::steps', kw: 'steps 手順 ステップ' },
  { key: 'analogy', name: 'たとえ話ブロック', sub: ':::analogy', kw: 'analogy たとえ 例え' },
  { key: 'deep', name: 'くわしい詳細（折りたたみ）', sub: ':::deep', kw: 'deep detail 詳細 仕様' },
  { key: 'warn', name: '注意コールアウト', sub: ':::warn', kw: 'warn warning 注意 警告' },
  { key: 'info', name: '補足コールアウト', sub: ':::info', kw: 'info note 補足 メモ' },
  { key: 'ba', name: 'Before → After 比較', sub: ':::ba', kw: 'ba before after 比較' },
  { key: 'glossary', name: '用語集（自動 ? バルーン）', sub: ':::glossary', kw: 'glossary 用語 辞書' },
];

let slashStart = -1, slashIdx = 0, slashFiltered = [];

function closeMenus() {
  exportMenu.classList.remove('open'); exportBtn.setAttribute('aria-expanded', 'false');
  moreMenu.classList.remove('open'); moreBtn.setAttribute('aria-expanded', 'false');
}

function closeSlash() {
  slashStart = -1;
  slashMenu.classList.remove('open');
}

function insertSnippet(key, replaceSlash = false) {
  const sn = SNIPPETS[key];
  if (!sn) return;
  pushHistory(true);
  let s = ed.selectionStart, e = ed.selectionEnd;
  if (replaceSlash && slashStart >= 0) { s = slashStart; e = ed.selectionEnd; }
  const sel = (replaceSlash ? '' : ed.value.slice(s, e)) || sn[1];
  const rep = sn[0] + sel + sn[2];
  ed.setRangeText(rep, s, e, 'select');
  ed.selectionStart = s + sn[0].length;
  ed.selectionEnd = s + sn[0].length + sel.length;
  closeSlash();
  closeMenus();
  pushHistory(true);
  ed.focus();
  markDirty(true);
  render();
}
document.querySelectorAll('[data-ins]').forEach(b => b.addEventListener('click', () => insertSnippet(b.dataset.ins)));

function renderSlash(q) {
  const ql = q.toLowerCase();
  slashFiltered = SLASH_ITEMS.filter(it => !ql || it.kw.toLowerCase().includes(ql) || it.name.includes(q) || it.key.includes(ql));
  if (!slashFiltered.length) { closeSlash(); return; }
  slashIdx = Math.min(slashIdx, slashFiltered.length - 1);
  slashMenu.innerHTML = slashFiltered.map((it, i) => `<button type="button" class="st-menu-item${i === slashIdx ? ' active' : ''}" data-slash-i="${i}"><span>${esc(it.name)}</span><span class="st-menu-sub">${esc(it.sub)}</span></button>`).join('');
  slashMenu.querySelectorAll('[data-slash-i]').forEach(b => b.addEventListener('mousedown', ev => { ev.preventDefault(); insertSnippet(slashFiltered[+b.dataset.slashI].key, true); }));
  const lineNo = ed.value.slice(0, ed.selectionStart).split('\n').length;
  slashMenu.style.top = Math.max(12, Math.min(ed.clientHeight - 220, lineNo * (appState.edFontSize * 1.8) - ed.scrollTop + 14)) + 'px';
  slashMenu.classList.add('open');
}

function checkSlashTrigger() {
  const pos = ed.selectionStart;
  if (pos !== ed.selectionEnd) { closeSlash(); return; }
  const lineStart = ed.value.lastIndexOf('\n', pos - 1) + 1;
  const m = ed.value.slice(lineStart, pos).match(/^\/([a-zA-Z0-9\u3040-\u30ff\u4e00-\u9fff]*)$/);
  if (m) { slashStart = lineStart; slashIdx = 0; renderSlash(m[1]); }
  else closeSlash();
}

exportBtn.addEventListener('click', e => {
  e.stopPropagation();
  const o = !exportMenu.classList.contains('open');
  closeMenus();
  if (o) { exportMenu.classList.add('open'); exportBtn.setAttribute('aria-expanded', 'true'); }
});
moreBtn.addEventListener('click', e => {
  e.stopPropagation();
  const o = !moreMenu.classList.contains('open');
  closeMenus();
  if (o) { moreMenu.classList.add('open'); moreBtn.setAttribute('aria-expanded', 'true'); }
});
document.addEventListener('click', e => {
  if (!exportMenu.contains(e.target) && e.target !== exportBtn && !moreMenu.contains(e.target) && e.target !== moreBtn) closeMenus();
  if (!docPop.contains(e.target) && e.target !== docBtn) { docPop.classList.remove('open'); docBtn.setAttribute('aria-expanded', 'false'); }
});

// Command Palette (⌘K)
let cmdItems = [], cmdIdx = 0;
function buildCmdItems() {
  return [
    { label: 'ファイル内を検索…', group: '検索', kbd: '⌘F', run: () => openFind(false) },
    { label: 'ファイル内を検索して置換…', group: '検索', kbd: '⌥⌘F', run: () => openFind(true) },
    { label: 'プロジェクト内を横断検索…', group: '検索', kbd: '⇧⌘F', run: openProjectSearch },
    { label: '元に戻す (Undo)', group: '編集', kbd: '⌘Z', run: doUndo },
    { label: 'やり直す (Redo)', group: '編集', kbd: '⌘⇧Z', run: doRedo },
    { label: 'Markdown を保存', group: 'ファイル', kbd: '⌘S', run: saveFile },
    { label: '名前を付けて保存…', group: 'ファイル', kbd: '⇧⌘S', run: saveFileAs },
    { label: 'ローカルファイルを開く…', group: 'ファイル', kbd: '⌘O', run: openFile },
    { label: 'プロジェクトフォルダを開く…', group: 'ファイル', kbd: '⇧⌘O', run: openFolder },
    { label: '白紙ドキュメントを新規作成', group: 'ファイル', kbd: '⌘N', run: () => { appState.fileHandle = null; setFileMeta('untitled.md', null, true); applyEditorValue(PRESETS.blank, '新規ドキュメントを作成しました'); } },
    { label: '単一 HTML として書き出す', group: '書き出し', kbd: '⇧⌘E', run: exportHtml },
    { label: 'PDF として印刷・保存', group: '書き出し', kbd: '⌘P', run: () => { pv.contentWindow?.focus(); pv.contentWindow?.print(); } },
    { label: 'Confluence Storage Format をコピー', group: '書き出し', kbd: '', run: async () => { await navigator.clipboard.writeText(toConfluence(ed.value)); showToast('Confluence 形式をコピーしました ✓'); } },
    { label: 'Confluence HTML / XML を取り込む…', group: 'インポート', kbd: '', run: () => { cfMod.classList.add('open'); cfIn.focus(); } },
    { label: '文字サイズを拡大', group: '表示', kbd: '⌘=', run: () => setEditorZoom(1.5) },
    { label: '文字サイズを縮小', group: '表示', kbd: '⌘-', run: () => setEditorZoom(-1.5) },
    { label: '文字サイズをリセット', group: '表示', kbd: '⌘0', run: () => setEditorZoom(0) },
    { label: '連動スクロールを切替', group: '表示', kbd: '', run: toggleSyncScroll },
    { label: '表示：分割モード', group: '表示', kbd: '⌘1', run: () => setViewMode('split') },
    { label: '表示：編集に集中', group: '表示', kbd: '⌘2', run: () => setViewMode('edit') },
    { label: '表示：プレビュー全画面', group: '表示', kbd: '⌘3', run: () => setViewMode('preview') },
    { label: 'サイドバーを開閉', group: '表示', kbd: '⌘\\', run: () => bodyEl.classList.toggle('no-side') },
    ...SLASH_ITEMS.map(it => ({ label: `ブロック挿入：${it.name}`, group: it.sub, kbd: '', kw: it.kw, run: () => insertSnippet(it.key) })),
    { label: '雛形：日本語ガイドを読み込む', group: 'テンプレート', kbd: '', run: () => applyEditorValue(PRESETS.ja, '日本語ガイド雛形を読み込みました') },
    { label: '雛形：English Guide を読み込む', group: 'テンプレート', kbd: '', run: () => applyEditorValue(PRESETS.en, 'English template loaded') },
    { label: '雛形：障害対応 Runbook を読み込む', group: 'テンプレート', kbd: '', run: () => applyEditorValue(PRESETS.runbook, 'Runbook 雛形を読み込みました') },
    ...appState.workspaceFiles.map(f => ({ label: `ファイルを開く：${f.name}`, group: 'ワークスペース', kbd: '', run: () => openByPath(f.path, f.name) })),
  ];
}

function renderCmdList() {
  const q = (cmdIn.value || '').trim().toLowerCase();
  const all = buildCmdItems();
  cmdItems = q ? all.filter(x => (x.label + ' ' + x.group + ' ' + (x.kw || '')).toLowerCase().includes(q)) : all.slice(0, 18);
  cmdIdx = Math.max(0, Math.min(cmdIdx, cmdItems.length - 1));
  if (!cmdItems.length) { cmdList.innerHTML = '<div class="st-side-empty">一致するコマンドがありません</div>'; return; }
  cmdList.innerHTML = cmdItems.map((it, i) => `<button type="button" class="st-cmd-item${i === cmdIdx ? ' active' : ''}" data-cmd-i="${i}"><span>${esc(it.label)}</span><span class="st-cmd-meta"><span>${esc(it.group)}</span>${it.kbd ? `<span class="st-kbd">${esc(it.kbd)}</span>` : ''}</span></button>`).join('');
  cmdList.querySelectorAll('[data-cmd-i]').forEach(b => b.addEventListener('click', () => { const it = cmdItems[+b.dataset.cmdI]; closeCmd(); it?.run(); }));
}

function openCmd() { closeMenus(); closeSlash(); cmdBg.classList.add('open'); cmdIn.value = ''; cmdIdx = 0; renderCmdList(); cmdIn.focus(); }
function closeCmd() { cmdBg.classList.remove('open'); ed.focus(); }

document.getElementById('btn-cmd').addEventListener('click', openCmd);
cmdBg.addEventListener('click', e => { if (e.target === cmdBg) closeCmd(); });
cmdIn.addEventListener('input', () => { cmdIdx = 0; renderCmdList(); });
cmdIn.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown') { e.preventDefault(); cmdIdx = (cmdIdx + 1) % Math.max(1, cmdItems.length); renderCmdList(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); cmdIdx = (cmdIdx - 1 + Math.max(1, cmdItems.length)) % Math.max(1, cmdItems.length); renderCmdList(); }
  else if (e.key === 'Enter') { e.preventDefault(); const it = cmdItems[cmdIdx]; closeCmd(); it?.run(); }
  else if (e.key === 'Escape') { e.preventDefault(); closeCmd(); }
});

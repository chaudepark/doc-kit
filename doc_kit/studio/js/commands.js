const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');

const HOST = {
  desktop: () => IS_TAURI,
  folders: () => IS_TAURI || appState.isStudioServer,
};

const inTextField = () => {
  const a = document.activeElement;
  return Boolean(a && (a.tagName === 'INPUT' || a === cfIn));
};
const undoKeysApply = () => !cmdBg.classList.contains('open') && !cfMod.classList.contains('open') && !inTextField();

function printPreview() {
  closeMenus();
  pv.contentWindow?.focus();
  const askedCrossOriginPreviewToPrintItself = postToPreview({ type: 'print' });
  if (!askedCrossOriginPreviewToPrintItself) showToast('プレビューの準備ができてから、もう一度お試しください');
}

async function copyConfluence() {
  closeMenus();
  const xml = toConfluence(ed.value);
  try {
    await navigator.clipboard.writeText(xml);
    showToast('Confluence Storage Format をコピーしました ✓');
  } catch (_) {
    openCopyByHand(xml);
  }
}

let copyReturnFocus = null;
function openCopyByHand(text) {
  copyReturnFocus = document.activeElement;
  copyOut.value = text;
  copyMod.classList.add('open');
  copyOut.focus();
  copyOut.select();
}

function closeCopyByHand() {
  copyMod.classList.remove('open');
  restoreFocus(copyReturnFocus, ed);
  copyReturnFocus = null;
}

let cfReturnFocus = null;
function openConfluenceImport() {
  cfReturnFocus = document.activeElement;
  closeMenus();
  cfMod.classList.add('open');
  cfIn.focus();
}

function closeConfluenceImport() {
  cfMod.classList.remove('open');
  restoreFocus(cfReturnFocus, ed);
  cfReturnFocus = null;
}

function toggleDoctor() {
  const o = docPop.classList.toggle('open');
  docBtn.setAttribute('aria-expanded', o ? 'true' : 'false');
}

const COMMANDS = [
  { id: 'edit-find', label: 'ファイル内を検索…', group: '検索', keys: ['mod+f'], menu: true, run: () => openFind(false) },
  { id: 'edit-replace', label: 'ファイル内を検索して置換…', group: '検索', keys: ['mod+alt+f'], menu: true, run: () => openFind(true) },
  { id: 'edit-find-project', label: 'プロジェクト内を横断検索…', group: '検索', keys: ['mod+shift+f'], menu: true, when: HOST.desktop, unavailable: 'プロジェクト横断検索はデスクトップ版で利用できます', run: openProjectSearch },
  { id: 'edit-undo', label: '元に戻す (Undo)', group: '編集', keys: ['mod+z'], menu: true, keyWhen: undoKeysApply, run: () => (inTextField() ? document.execCommand('undo') : doUndo()) },
  { id: 'edit-redo', label: 'やり直す (Redo)', group: '編集', keys: ['mod+shift+z', 'mod+y'], menu: true, keyWhen: undoKeysApply, run: () => (inTextField() ? document.execCommand('redo') : doRedo()) },
  { id: 'file-save', label: 'Markdown を保存', group: 'ファイル', keys: ['mod+s'], menu: true, run: () => saveFile() },
  { id: 'file-save-as', label: '名前を付けて保存…', group: 'ファイル', keys: ['mod+shift+s'], menu: true, run: saveFileAs },
  { id: 'file-open', label: 'ローカルファイルを開く…', group: 'ファイル', keys: ['mod+o'], menu: true, run: openFile },
  { id: 'file-open-folder', label: 'プロジェクトフォルダを開く…', group: 'ファイル', keys: ['mod+shift+o'], menu: true, when: HOST.folders, unavailable: 'フォルダ一覧は Tauri デスクトップ版または dockit studio で利用できます', run: openFolder },
  { id: 'file-new', label: '白紙ドキュメントを新規作成', group: 'ファイル', keys: ['mod+n'], menu: true, run: async () => { closeMenus(); if (await newDocument()) ed.focus(); } },
  { id: 'file-export-html', label: '単一 HTML として書き出す', group: '書き出し', keys: ['mod+shift+e'], menu: true, run: exportHtml },
  { id: 'file-export-pdf', label: 'PDF として印刷・保存', group: '書き出し', keys: ['mod+p'], menu: true, run: printPreview },
  { id: 'file-copy-confluence', label: 'Confluence Storage Format をコピー', group: '書き出し', menu: true, run: copyConfluence },
  { id: 'file-import-confluence', label: 'Confluence HTML / XML を取り込む…', group: 'インポート', menu: true, run: openConfluenceImport },
  { id: 'view-zoom-in', label: '文字サイズを拡大', group: '表示', keys: ['mod+=', 'mod++'], menu: true, run: () => setEditorZoom(1.5) },
  { id: 'view-zoom-out', label: '文字サイズを縮小', group: '表示', keys: ['mod+-'], menu: true, run: () => setEditorZoom(-1.5) },
  { id: 'view-zoom-reset', label: '文字サイズをリセット', group: '表示', keys: ['mod+0'], menu: true, run: () => setEditorZoom(0) },
  { id: 'view-sync-scroll', label: '連動スクロールを切替', group: '表示', menu: true, run: toggleSyncScroll },
  { id: 'view-mode-split', label: '表示：分割モード', group: '表示', keys: ['mod+1'], menu: true, run: () => setViewMode('split') },
  { id: 'view-mode-edit', label: '表示：編集に集中', group: '表示', keys: ['mod+2'], menu: true, run: () => setViewMode('edit') },
  { id: 'view-mode-preview', label: '表示：プレビュー全画面', group: '表示', keys: ['mod+3'], menu: true, run: () => setViewMode('preview') },
  { id: 'view-sidebar', label: 'サイドバーを開閉', group: '表示', keys: ['mod+\\'], menu: true, run: () => bodyEl.classList.toggle('no-side') },
  { id: 'view-doctor', label: '可読性診断 (Doctor) を開閉', group: '表示', keys: ['mod+shift+m'], menu: true, run: toggleDoctor },
  { id: 'view-cmd', label: 'コマンドパレット', group: '表示', keys: ['mod+k'], menu: true, palette: false, run: () => (cmdBg.classList.contains('open') ? closeCmd() : openCmd()) },
  { id: 'format-bold', label: '太字', group: '書式', keys: ['mod+b'], keyWhen: () => document.activeElement === ed, run: () => insertSnippet('bold') },
  { id: 'format-mark', label: 'ハイライト', group: '書式', keys: ['mod+shift+h'], keyWhen: () => document.activeElement === ed, run: () => insertSnippet('mark') },
  { id: 'help-welcome', label: '雛形：日本語ガイドを読み込む', group: 'テンプレート', menu: true, run: () => loadPreset('ja', '日本語ガイド雛形を読み込みました') },
  { id: 'template-en', label: '雛形：English Guide を読み込む', group: 'テンプレート', run: () => loadPreset('en', 'English template loaded') },
  { id: 'help-runbook', label: '雛形：障害対応 Runbook を読み込む', group: 'テンプレート', menu: true, run: () => loadPreset('runbook', 'Runbook 雛形を読み込みました') },
];
const COMMAND_BY_ID = new Map(COMMANDS.map(c => [c.id, c]));

const commandAvailable = c => Boolean(c) && (!c.when || c.when());

function runCommand(id) {
  const c = COMMAND_BY_ID.get(id);
  if (!c) return;
  if (!commandAvailable(c)) {
    if (c.unavailable) showToast(c.unavailable);
    return Promise.resolve();
  }
  const showFailureThatEscapedTheCommand = e => showToast(`「${c.label}」を実行できませんでした: ${errorText(e)}`);
  try {
    return Promise.resolve(c.run()).catch(showFailureThatEscapedTheCommand);
  } catch (e) {
    showFailureThatEscapedTheCommand(e);
    return Promise.resolve();
  }
}

function modifiersAndKeyOfShortcut(spec) {
  const modifiers = spec.split('+');
  let key = modifiers.pop();
  if (key === '' && spec.endsWith('++')) { modifiers.pop(); key = '+'; }
  return { modifiers, key };
}

function formatKeys(spec) {
  if (!spec) return '';
  const { modifiers, key } = modifiersAndKeyOfShortcut(spec);
  const label = key.length === 1 ? key.toUpperCase() : key;
  if (IS_MAC) return macShortcutLabel(modifiers, label);
  return ctrlShortcutLabel(modifiers, label);
}

function macShortcutLabel(modifiers, label) {
  const has = m => modifiers.includes(m);
  return (has('alt') ? '⌥' : '') + (has('shift') ? '⇧' : '') + (has('mod') ? '⌘' : '') + label;
}

function ctrlShortcutLabel(modifiers, label) {
  const has = m => modifiers.includes(m);
  return [has('mod') && 'Ctrl', has('alt') && 'Alt', has('shift') && 'Shift', label].filter(Boolean).join('+');
}

function keyMatches(spec, e) {
  const { modifiers, key } = modifiersAndKeyOfShortcut(spec);
  if (Boolean(e.metaKey || e.ctrlKey) !== modifiers.includes('mod')) return false;
  if (Boolean(e.altKey) !== modifiers.includes('alt')) return false;
  if (/^[a-z]$/.test(key)) return letterKeyMatches(key, modifiers, e);
  return digitOrSymbolKeyMatchesTypedCharacterShiftIncluded(key, e);
}

function letterKeyMatches(key, modifiers, e) {
  if (Boolean(e.shiftKey) !== modifiers.includes('shift')) return false;
  const typedLetter = (e.key || '').toLowerCase();
  if (/^[a-z]$/.test(typedLetter)) return typedLetter === key;
  return physicalLetterKeyMatchesWhenOptionChangedTheTypedCharacter(key, e);
}

function physicalLetterKeyMatchesWhenOptionChangedTheTypedCharacter(key, e) {
  return e.code === 'Key' + key.toUpperCase();
}

function digitOrSymbolKeyMatchesTypedCharacterShiftIncluded(key, e) {
  return e.key === key;
}

function commandForKey(e) {
  for (const c of COMMANDS) {
    if (c.keys && c.keys.some(k => keyMatches(k, e))) return c;
  }
  return null;
}

function paletteCommands() {
  return COMMANDS
    .filter(c => c.palette !== false && commandAvailable(c))
    .map(c => ({ label: c.label, group: c.group, kbd: formatKeys(c.keys && c.keys[0]), run: () => runCommand(c.id) }));
}

function refreshCommandUi() {
  document.querySelectorAll('[data-cmd]').forEach(el => {
    el.hidden = !commandAvailable(COMMAND_BY_ID.get(el.dataset.cmd));
  });
  const tab = document.getElementById('tab-search');
  if (tab) tab.hidden = !commandAvailable(COMMAND_BY_ID.get('edit-find-project'));
  if (!IS_TAURI) explainBrowserTakesDroppedFilesButNotFolders();
}

function explainBrowserTakesDroppedFilesButNotFolders() {
  const dropMsg = document.querySelector('#drop-overlay span');
  if (dropMsg) dropMsg.textContent = '.md・Confluence HTML をドロップして開く';
  const empty = document.querySelector('#side-list .st-side-empty');
  if (empty && !appState.isStudioServer) empty.textContent = 'フォルダの一覧はデスクトップ版または dockit studio で使えます。.md ファイルはドラッグ＆ドロップで開けます。';
}

document.querySelectorAll('[data-cmd]').forEach(el => el.addEventListener('click', () => {
  closeMenus();
  runCommand(el.dataset.cmd);
}));

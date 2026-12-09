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
  ed.removeAttribute('aria-activedescendant');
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
  // A listbox the editor drives: focus stays in the editor, which names the active option
  slashMenu.innerHTML = slashFiltered.map((it, i) => `<button type="button" class="st-menu-item${i === slashIdx ? ' active' : ''}" role="option" id="slash-opt-${i}" aria-selected="${i === slashIdx}" tabindex="-1" data-slash-i="${i}"><span>${esc(it.name)}</span><span class="st-menu-sub">${esc(it.sub)}</span></button>`).join('');
  ed.setAttribute('aria-activedescendant', 'slash-opt-' + slashIdx);
  slashMenu.querySelectorAll('[data-slash-i]').forEach(b => b.addEventListener('mousedown', ev => { ev.preventDefault(); insertSnippet(slashFiltered[+b.dataset.slashI].key, true); }));
  const below = editorLineTop(ed.selectionStart) + editorLineHeight() - ed.scrollTop;
  slashMenu.style.top = Math.max(12, Math.min(ed.clientHeight - 220, below)) + 'px';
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

// Menu buttons: click toggles; ↓ / ↑ open and focus the first / last item; in the menu ↑ ↓ Home End
// move, Esc closes and returns to the button, Tab closes
const menuItems = menu => [...menu.querySelectorAll('[role=menuitem]')].filter(b => !b.hidden);
function openMenu(btn, menu) {
  closeMenus();
  menu.classList.add('open');
  btn.setAttribute('aria-expanded', 'true');
}
for (const [btn, menu] of [[exportBtn, exportMenu], [moreBtn, moreMenu]]) {
  btn.addEventListener('click', e => {
    e.stopPropagation();
    if (menu.classList.contains('open')) closeMenus();
    else openMenu(btn, menu);
  });
  btn.addEventListener('keydown', e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    openMenu(btn, menu);
    const items = menuItems(menu);
    items[e.key === 'ArrowDown' ? 0 : items.length - 1]?.focus();
  });
  menu.addEventListener('keydown', e => {
    const items = menuItems(menu);
    const i = items.indexOf(document.activeElement);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
    if (to !== undefined && items.length) {
      e.preventDefault();
      items[(to + items.length) % items.length].focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeMenus();
      btn.focus();
    } else if (e.key === 'Tab') {
      closeMenus();
    }
  });
}
document.addEventListener('click', e => {
  if (!exportMenu.contains(e.target) && e.target !== exportBtn && !moreMenu.contains(e.target) && e.target !== moreBtn) closeMenus();
  if (!docPop.contains(e.target) && e.target !== docBtn) { docPop.classList.remove('open'); docBtn.setAttribute('aria-expanded', 'false'); }
});

// Command Palette (⌘K)
let cmdItems = [], cmdIdx = 0;
function buildCmdItems() {
  return [
    ...paletteCommands(),
    ...SLASH_ITEMS.map(it => ({ label: `ブロック挿入：${it.name}`, group: it.sub, kbd: '', kw: it.kw, run: () => insertSnippet(it.key) })),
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

let cmdReturnFocus = null;
function openCmd() { cmdReturnFocus = document.activeElement; closeMenus(); closeSlash(); cmdBg.classList.add('open'); cmdIn.value = ''; cmdIdx = 0; renderCmdList(); cmdIn.focus(); }
function closeCmd() { cmdBg.classList.remove('open'); restoreFocus(cmdReturnFocus, ed); cmdReturnFocus = null; }
cmdBg.addEventListener('keydown', e => trapTab(e, cmdBg.querySelector('[role=dialog]')));

cmdBg.addEventListener('click', e => { if (e.target === cmdBg) closeCmd(); });
cmdIn.addEventListener('input', () => { cmdIdx = 0; renderCmdList(); });
cmdIn.addEventListener('keydown', e => {
  if (isImeComposing(e)) return;
  if (e.key === 'ArrowDown') { e.preventDefault(); cmdIdx = (cmdIdx + 1) % Math.max(1, cmdItems.length); renderCmdList(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); cmdIdx = (cmdIdx - 1 + Math.max(1, cmdItems.length)) % Math.max(1, cmdItems.length); renderCmdList(); }
  else if (e.key === 'Enter') { e.preventDefault(); const it = cmdItems[cmdIdx]; closeCmd(); it?.run(); }
  else if (e.key === 'Escape') { e.preventDefault(); closeCmd(); }
});

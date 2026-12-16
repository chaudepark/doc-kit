const SNIPPET_NAMES = new Set(['h2', 'bold', 'mark', 'code', 'ruby', 'kbd', 'tldr', 'analogy', 'steps', 'flow', 'check', 'deep', 'warn', 'info', 'ba', 'glossary']);
const SELECTION_IN_A_SNIPPET = '{text}';

function snippetParts(name) {
  const [before, after] = studioTemplate(`snippet.${name}`).split(SELECTION_IN_A_SNIPPET);
  return [before, studioTemplate(`snippet.${name}.text`), after];
}

const SLASH_BLOCKS = [
  { key: 'tldr', sub: ':::tldr' },
  { key: 'flow', sub: ':::flow' },
  { key: 'check', sub: '- [ ]' },
  { key: 'steps', sub: ':::steps' },
  { key: 'analogy', sub: ':::analogy' },
  { key: 'deep', sub: ':::deep' },
  { key: 'warn', sub: ':::warn' },
  { key: 'info', sub: ':::info' },
  { key: 'ba', sub: ':::ba' },
  { key: 'glossary', sub: ':::glossary' },
];

const slashItems = () => SLASH_BLOCKS.map(it => ({ ...it, name: uiText(`block.${it.key}`), kw: uiText(`block.${it.key}.keywords`) }));

let slashStart = -1, slashIdx = 0, slashFiltered = [];

function closeMenus() {
  exportMenu.classList.remove('open'); exportButton.setAttribute('aria-expanded', 'false');
  moreMenu.classList.remove('open'); moreButton.setAttribute('aria-expanded', 'false');
}

function closeSlash() {
  slashStart = -1;
  slashMenu.classList.remove('open');
  editor.removeAttribute('aria-activedescendant');
}

function insertSnippet(key, replaceSlash = false) {
  if (!SNIPPET_NAMES.has(key)) return;
  const sn = snippetParts(key);
  pushHistory(true);
  let s = editor.selectionStart, e = editor.selectionEnd;
  if (replaceSlash && slashStart >= 0) { s = slashStart; e = editor.selectionEnd; }
  const sel = (replaceSlash ? '' : editor.value.slice(s, e)) || sn[1];
  const rep = sn[0] + sel + sn[2];
  editor.setRangeText(rep, s, e, 'select');
  editor.selectionStart = s + sn[0].length;
  editor.selectionEnd = s + sn[0].length + sel.length;
  closeSlash();
  closeMenus();
  pushHistory(true);
  editor.focus();
  markDirty(true);
  render();
}
document.querySelectorAll('[data-ins]').forEach(b => b.addEventListener('click', () => insertSnippet(b.dataset.ins)));

function renderSlash(q) {
  const ql = q.toLowerCase();
  slashFiltered = slashItems().filter(it => !ql || it.kw.toLowerCase().includes(ql) || it.name.includes(q) || it.key.includes(ql));
  if (!slashFiltered.length) { closeSlash(); return; }
  slashIdx = Math.min(slashIdx, slashFiltered.length - 1);
  slashMenu.innerHTML = unwrapMarkup(html`${slashFiltered.map((it, i) => html`<button type="button" class="st-menu-item${i === slashIdx ? ' active' : ''}" role="option" id="slash-opt-${i}" aria-selected="${i === slashIdx}" tabindex="-1" data-slash-i="${i}"><span>${it.name}</span><span class="st-menu-sub">${it.sub}</span></button>`)}`);
  editor.setAttribute('aria-activedescendant', 'slash-opt-' + slashIdx);
  slashMenu.querySelectorAll('[data-slash-i]').forEach(b => b.addEventListener('mousedown', ev => { ev.preventDefault(); insertSnippet(slashFiltered[+b.dataset.slashI].key, true); }));
  const below = editorLineTop(editor.selectionStart) + editorLineHeight() - editor.scrollTop;
  slashMenu.style.top = Math.max(12, Math.min(editor.clientHeight - 220, below)) + 'px';
  slashMenu.classList.add('open');
}

function checkSlashTrigger() {
  const pos = editor.selectionStart;
  if (pos !== editor.selectionEnd) { closeSlash(); return; }
  const lineStart = editor.value.lastIndexOf('\n', pos - 1) + 1;
  const m = editor.value.slice(lineStart, pos).match(/^\/([\p{L}\p{N}]*)$/u);
  if (m) { slashStart = lineStart; slashIdx = 0; renderSlash(m[1]); }
  else closeSlash();
}

const menuItems = menu => [...menu.querySelectorAll('[role=menuitem]')].filter(b => !b.hidden);
function openMenu(btn, menu) {
  closeMenus();
  menu.classList.add('open');
  btn.setAttribute('aria-expanded', 'true');
}
for (const [btn, menu] of [[exportButton, exportMenu], [moreButton, moreMenu]]) {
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
  if (!exportMenu.contains(e.target) && e.target !== exportButton && !moreMenu.contains(e.target) && e.target !== moreButton) closeMenus();
  if (!docPop.contains(e.target) && e.target !== docButton) { docPop.classList.remove('open'); docButton.setAttribute('aria-expanded', 'false'); }
});

let cmdItems = [], cmdIdx = 0;
function buildCmdItems() {
  return [
    ...paletteCommands(),
    ...slashItems().map(it => ({ label: uiText('palette.insertBlock', { name: it.name }), group: it.sub, kbd: '', kw: it.kw, run: () => insertSnippet(it.key) })),
    ...appState.workspaceFiles.map(f => ({ label: uiText('palette.openFile', { name: f.name }), group: uiText('sidebar.title'), kbd: '', run: () => openByPath(f.path, f.name) })),
  ];
}

function renderCmdList() {
  const q = (cmdIn.value || '').trim().toLowerCase();
  const all = buildCmdItems();
  cmdItems = q ? all.filter(x => (x.label + ' ' + x.group + ' ' + (x.kw || '')).toLowerCase().includes(q)) : all.slice(0, 18);
  cmdIdx = Math.max(0, Math.min(cmdIdx, cmdItems.length - 1));
  if (!cmdItems.length) { cmdList.innerHTML = unwrapMarkup(html`<div class="st-side-empty">${uiText('palette.noMatch')}</div>`); return; }
  cmdList.innerHTML = unwrapMarkup(html`${cmdItems.map((it, i) => html`<button type="button" class="st-cmd-item${i === cmdIdx ? ' active' : ''}" data-cmd-i="${i}"><span>${it.label}</span><span class="st-cmd-meta"><span>${it.group}</span>${it.kbd ? html`<span class="st-kbd">${it.kbd}</span>` : ''}</span></button>`)}`);
  cmdList.querySelectorAll('[data-cmd-i]').forEach(b => b.addEventListener('click', () => { const it = cmdItems[+b.dataset.cmdI]; closeCmd(); it?.run(); }));
}

let cmdReturnFocus = null;
function openCmd() { cmdReturnFocus = document.activeElement; closeMenus(); closeSlash(); cmdBg.classList.add('open'); cmdIn.value = ''; cmdIdx = 0; renderCmdList(); cmdIn.focus(); }
function closeCmd() { cmdBg.classList.remove('open'); restoreFocus(cmdReturnFocus, editor); cmdReturnFocus = null; }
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

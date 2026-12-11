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

const slashItems = () => SLASH_BLOCKS.map(it => ({ ...it, name: ui(`block.${it.key}`), kw: ui(`block.${it.key}.keywords`) }));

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
  if (!SNIPPET_NAMES.has(key)) return;
  const sn = snippetParts(key);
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
  slashFiltered = slashItems().filter(it => !ql || it.kw.toLowerCase().includes(ql) || it.name.includes(q) || it.key.includes(ql));
  if (!slashFiltered.length) { closeSlash(); return; }
  slashIdx = Math.min(slashIdx, slashFiltered.length - 1);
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
  const m = ed.value.slice(lineStart, pos).match(/^\/([\p{L}\p{N}]*)$/u);
  if (m) { slashStart = lineStart; slashIdx = 0; renderSlash(m[1]); }
  else closeSlash();
}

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

let cmdItems = [], cmdIdx = 0;
function buildCmdItems() {
  return [
    ...paletteCommands(),
    ...slashItems().map(it => ({ label: ui('palette.insertBlock', { name: it.name }), group: it.sub, kbd: '', kw: it.kw, run: () => insertSnippet(it.key) })),
    ...appState.workspaceFiles.map(f => ({ label: ui('palette.openFile', { name: f.name }), group: ui('sidebar.title'), kbd: '', run: () => openByPath(f.path, f.name) })),
  ];
}

function renderCmdList() {
  const q = (cmdIn.value || '').trim().toLowerCase();
  const all = buildCmdItems();
  cmdItems = q ? all.filter(x => (x.label + ' ' + x.group + ' ' + (x.kw || '')).toLowerCase().includes(q)) : all.slice(0, 18);
  cmdIdx = Math.max(0, Math.min(cmdIdx, cmdItems.length - 1));
  if (!cmdItems.length) { cmdList.innerHTML = `<div class="st-side-empty">${esc(ui('palette.noMatch'))}</div>`; return; }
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

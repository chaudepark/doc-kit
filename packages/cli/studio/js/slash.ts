import { studioTemplate, uiText } from './language.ts';
import { editText, editor, editorLineBox, editorLineOf, editorView } from './editor.ts';
import { html, unwrapMarkup, type Markup } from './markup.ts';
import { closeMenus } from './menus.ts';
import { datasetOf } from './schemas/page.ts';
import { showEditorIfReading, slashMenu } from './state.ts';

type SlashBlock = { readonly key: string; readonly sub: string };
type SlashItem = SlashBlock & { readonly name: string; readonly kw: string };
type SnippetParts = readonly [before: string, placeholder: string, after: string];
type SnippetRange = readonly [start: number, end: number];

const SNIPPET_NAMES = new Set(['h2', 'bold', 'mark', 'code', 'ruby', 'kbd', 'tldr', 'analogy', 'steps', 'flow', 'check', 'deep', 'warn', 'info', 'ba', 'glossary']);
const SELECTION_IN_A_SNIPPET = '{text}';
const SLASH_MENU_TOP_MIN = 12;
const SLASH_MENU_ROOM_BELOW = 220;

function snippetParts(name: string): SnippetParts {
  const [before = '', after = ''] = studioTemplate(`snippet.${name}`).split(SELECTION_IN_A_SNIPPET);
  return [before, studioTemplate(`snippet.${name}.text`), after];
}

const SLASH_BLOCKS: readonly SlashBlock[] = [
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

const slashItems = (): SlashItem[] => SLASH_BLOCKS.map(block => ({ ...block, name: uiText(`block.${block.key}`), kw: uiText(`block.${block.key}.keywords`) }));

let slashStart = -1;
let slashIndex = 0;
let slashFiltered: SlashItem[] = [];

function closeSlash(): void {
  slashStart = -1;
  slashMenu.classList.remove('open');
  editor.removeAttribute('aria-activedescendant');
}

function snippetRange(replaceSlash: boolean): SnippetRange {
  if (replaceSlash && slashStart >= 0) return [slashStart, editor.selectionEnd];
  return [editor.selectionStart, editor.selectionEnd];
}

function insertSnippet(key: string, replaceSlash = false): void {
  if (!SNIPPET_NAMES.has(key)) return;
  const [before, placeholder, after] = snippetParts(key);
  const [start, end] = snippetRange(replaceSlash);
  const selected = (replaceSlash ? '' : editor.value.slice(start, end)) || placeholder;
  closeSlash();
  closeMenus();
  showEditorIfReading();
  const selectionStart = start + before.length;
  editText(before + selected + after, [start, end], [selectionStart, selectionStart + selected.length]);
}

function insertSnippetOfButton(button: Element): void {
  const key = datasetOf(button)?.['ins'];
  if (typeof key === 'string') insertSnippet(key);
}

function insertSlashItemAt(index: number): void {
  const item = slashFiltered[index];
  if (item) insertSnippet(item.key, true);
}

const slashItemMatches = (item: SlashItem, query: string): boolean => {
  const lowered = query.toLowerCase();
  return !lowered || item.kw.toLowerCase().includes(lowered) || item.name.includes(query) || item.key.includes(lowered);
};

const slashOptionHtml = (item: SlashItem, index: number): Markup => html`<button type="button" class="st-menu-item${index === slashIndex ? ' active' : ''}" role="option" id="slash-opt-${index}" aria-selected="${index === slashIndex}" tabindex="-1" data-slash-i="${index}"><span>${item.name}</span><span class="st-menu-sub">${item.sub}</span></button>`;

function insertSlashOptionOnPress(event: Event, option: Element): void {
  event.preventDefault();
  insertSlashItemAt(Number(datasetOf(option)?.['slashI']));
}

function placeSlashMenuUnderTheCaret(): void {
  const caretLineBox = editorLineBox(editorLineOf(editor.selectionStart));
  const below = caretLineBox ? caretLineBox.bottom - editorView.container.getBoundingClientRect().top : 0;
  slashMenu.style.top = Math.max(SLASH_MENU_TOP_MIN, Math.min(editorView.container.clientHeight - SLASH_MENU_ROOM_BELOW, below)) + 'px';
}

function renderSlash(query: string): void {
  slashFiltered = slashItems().filter(item => slashItemMatches(item, query));
  if (!slashFiltered.length) {
    closeSlash();
    return;
  }
  slashIndex = Math.min(slashIndex, slashFiltered.length - 1);
  slashMenu.innerHTML = unwrapMarkup(html`${slashFiltered.map(slashOptionHtml)}`);
  editor.setAttribute('aria-activedescendant', 'slash-opt-' + slashIndex);
  slashMenu.querySelectorAll('[data-slash-i]').forEach(option => option.addEventListener('mousedown', event => insertSlashOptionOnPress(event, option)));
  placeSlashMenuUnderTheCaret();
  slashMenu.classList.add('open');
}

function slashTypedAtLineStart(): { readonly lineStart: number; readonly query: string } | null {
  const caret = editor.selectionStart;
  if (caret !== editor.selectionEnd) return null;
  const lineStart = editor.value.lastIndexOf('\n', caret - 1) + 1;
  const typed = /^\/([\p{L}\p{N}]*)$/u.exec(editor.value.slice(lineStart, caret));
  return typed ? { lineStart, query: typed[1] ?? '' } : null;
}

function checkSlashTrigger(): void {
  const typed = slashTypedAtLineStart();
  if (!typed) {
    closeSlash();
    return;
  }
  slashStart = typed.lineStart;
  slashIndex = 0;
  renderSlash(typed.query);
}

const rerenderSlashMenuForTypedQuery = (): void => renderSlash(editor.value.slice(slashStart + 1, editor.selectionStart));

function moveInSlashMenu(step: number): void {
  slashIndex = (slashIndex + step + slashFiltered.length) % slashFiltered.length;
  rerenderSlashMenuForTypedQuery();
}

const OPEN_SLASH_MENU_KEY_ACTIONS = new Map<string, () => void>([
  ['ArrowDown', () => moveInSlashMenu(1)],
  ['ArrowUp', () => moveInSlashMenu(-1)],
  ['Enter', () => insertSlashItemAt(slashIndex)],
  ['Tab', () => insertSlashItemAt(slashIndex)],
  ['Escape', () => closeSlash()],
]);

function handledKeyInOpenSlashMenu(event: KeyboardEvent): boolean {
  const action = OPEN_SLASH_MENU_KEY_ACTIONS.get(event.key);
  if (!action) return false;
  event.preventDefault();
  action();
  return true;
}

document.querySelectorAll('[data-ins]').forEach(button => button.addEventListener('click', () => insertSnippetOfButton(button)));

export { type SlashItem, SLASH_BLOCKS, SNIPPET_NAMES, checkSlashTrigger, closeSlash, handledKeyInOpenSlashMenu, insertSnippet, renderSlash, slashItems, snippetParts };

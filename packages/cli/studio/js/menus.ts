import { docButton, docPop, exportButton, exportMenu, moreButton, moreMenu } from './state.ts';

type MenuPair = readonly [button: HTMLButtonElement, menu: HTMLElement];

const MENU_PAIRS: readonly MenuPair[] = [[exportButton, exportMenu], [moreButton, moreMenu]];

function closeMenus(): void {
  exportMenu.classList.remove('open');
  exportButton.setAttribute('aria-expanded', 'false');
  moreMenu.classList.remove('open');
  moreButton.setAttribute('aria-expanded', 'false');
}

const menuItems = (menu: HTMLElement): HTMLElement[] => [...menu.querySelectorAll('[role=menuitem]')].flatMap(item => (item instanceof HTMLElement && !item.hidden ? [item] : []));

function openMenu(button: HTMLButtonElement, menu: HTMLElement): void {
  closeMenus();
  menu.classList.add('open');
  button.setAttribute('aria-expanded', 'true');
}

function toggleMenu(event: MouseEvent, [button, menu]: MenuPair): void {
  event.stopPropagation();
  if (menu.classList.contains('open')) closeMenus();
  else openMenu(button, menu);
}

function openMenuAtAnEnd(event: KeyboardEvent, [button, menu]: MenuPair): void {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault();
  openMenu(button, menu);
  const items = menuItems(menu);
  items[event.key === 'ArrowDown' ? 0 : items.length - 1]?.focus();
}

function menuMoveTarget(key: string, current: number, count: number): number | undefined {
  return new Map([['ArrowDown', current + 1], ['ArrowUp', current - 1], ['Home', 0], ['End', count - 1]]).get(key);
}

function leaveMenuOnEscapeOrTab(event: KeyboardEvent, button: HTMLButtonElement): void {
  if (event.key === 'Tab') closeMenus();
  if (event.key !== 'Escape') return;
  event.preventDefault();
  event.stopPropagation();
  closeMenus();
  button.focus();
}

function moveInMenu(event: KeyboardEvent, [button, menu]: MenuPair): void {
  const items = menuItems(menu);
  const current = items.findIndex(item => item === document.activeElement);
  const target = menuMoveTarget(event.key, current, items.length);
  if (target === undefined || !items.length) {
    leaveMenuOnEscapeOrTab(event, button);
    return;
  }
  event.preventDefault();
  items[(target + items.length) % items.length]?.focus();
}

const isOutsideTheMenus = (target: Node | null): boolean => !exportMenu.contains(target) && target !== exportButton && !moreMenu.contains(target) && target !== moreButton;
const isOutsideTheDoctor = (target: Node | null): boolean => !docPop.contains(target) && target !== docButton;

function closeWhatAClickLeaves(event: MouseEvent): void {
  const target = event.target instanceof Node ? event.target : null;
  if (isOutsideTheMenus(target)) closeMenus();
  if (!isOutsideTheDoctor(target)) return;
  docPop.classList.remove('open');
  docButton.setAttribute('aria-expanded', 'false');
}

for (const pair of MENU_PAIRS) {
  const [button, menu] = pair;
  button.addEventListener('click', event => toggleMenu(event, pair));
  button.addEventListener('keydown', event => openMenuAtAnEnd(event, pair));
  menu.addEventListener('keydown', event => moveInMenu(event, pair));
}
document.addEventListener('click', closeWhatAClickLeaves);

export { MENU_PAIRS, closeMenus, closeWhatAClickLeaves, menuItems, menuMoveTarget, moveInMenu, openMenu, openMenuAtAnEnd, toggleMenu };

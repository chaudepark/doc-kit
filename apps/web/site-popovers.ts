import { allMatching, onClick } from './site-dom.ts';

const termButtons = allMatching('.term-q');

function closeAllPopovers(): void {
  allMatching('.term-pop.open').forEach(popover => popover.classList.remove('open'));
  termButtons.forEach(button => button.setAttribute('aria-expanded', 'false'));
}

function togglePopover(button: Element, event: Event): void {
  event.stopPropagation();
  const popover = button.nextElementSibling;
  const willOpen = popover && !popover.classList.contains('open');
  closeAllPopovers();
  if (!willOpen) return;
  popover.classList.add('open');
  button.setAttribute('aria-expanded', 'true');
}

function listenToTermPopovers(): void {
  onClick(termButtons, togglePopover);
  document.addEventListener('click', closeAllPopovers);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeAllPopovers();
  });
}

export { listenToTermPopovers };

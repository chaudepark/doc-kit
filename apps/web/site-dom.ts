const pageRoot = document.documentElement;

const allMatching = (selector: string): Element[] => Array.from(document.querySelectorAll(selector));

const isEnglish = (): boolean => pageRoot.lang === 'en';

function setHidden(element: Element, hidden: boolean): void {
  if (element instanceof HTMLElement) element.hidden = hidden;
}

function markPressedWhere(elements: readonly Element[], pressed: (element: Element) => boolean): void {
  elements.forEach(element => element.setAttribute('aria-pressed', String(pressed(element))));
}

function onClick(elements: readonly Element[], listener: (element: Element, event: Event) => void): void {
  elements.forEach(element => element.addEventListener('click', event => listener(element, event)));
}

export { allMatching, isEnglish, markPressedWhere, onClick, pageRoot, setHidden };

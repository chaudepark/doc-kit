function pageElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (element === null) throw new Error(`Studio's page has no element with id="${id}"`);
  return element;
}

function taggedPageElement<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, id: string): HTMLElementTagNameMap[Tag] {
  const element = document.getElementsByTagName(tag).namedItem(id);
  if (element === null) throw new Error(`Studio's page has no <${tag}> with id="${id}"`);
  return element;
}

function isPageRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return (typeof value === 'object' || typeof value === 'function') && value !== null;
}

function isShownFocusTarget(candidate: unknown): candidate is HTMLElement {
  if (candidate === document.body || !isPageRecord(candidate)) return false;
  return candidate['isConnected'] !== false && typeof candidate['focus'] === 'function' && candidate['offsetParent'] !== null;
}

function isEnabledAndShown(element: Element): element is HTMLElement {
  return !Reflect.get(element, 'disabled') && !Reflect.get(element, 'hidden') && Reflect.get(element, 'offsetParent') !== null;
}

function titleOf(element: Element): string {
  const title: unknown = Reflect.get(element, 'title');
  return typeof title === 'string' ? title : '';
}

function datasetOf(target: unknown): Readonly<Record<string, unknown>> | undefined {
  if (!isPageRecord(target)) return undefined;
  const dataset = target['dataset'];
  return isPageRecord(dataset) ? dataset : undefined;
}

function i18nParamsFrom(text: string): Readonly<Record<string, unknown>> | undefined {
  const params: unknown = JSON.parse(text);
  return isPageRecord(params) ? params : undefined;
}

export { datasetOf, i18nParamsFrom, isEnabledAndShown, isPageRecord, isShownFocusTarget, pageElement, taggedPageElement, titleOf };

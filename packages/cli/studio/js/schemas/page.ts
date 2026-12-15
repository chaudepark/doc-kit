function pageElement(id: 'ed'): HTMLTextAreaElement;
function pageElement(id: 'pv'): HTMLIFrameElement;
function pageElement(id: 'kit-css' | 'kit-js'): HTMLScriptElement;
function pageElement(id: 'side-filter' | 'cmd-in'): HTMLInputElement;
function pageElement(id: 'file-label' | 'btn-doctor' | 'btn-undo' | 'btn-redo' | 'btn-export-menu' | 'btn-more-blocks' | 'btn-sync' | 'link-cancel'): HTMLButtonElement;
function pageElement(id: 'stat' | 'stat-pos' | 'stat-count' | 'stat-hist' | 'st-body' | 'st-split' | 'side-handle' | 'split-handle'): HTMLElement;
function pageElement(id: 'file-name' | 'side-list' | 'side-title' | 'doc-pop' | 'doc-pop-title' | 'doc-pop-body' | 'export-menu' | 'more-blocks-menu'): HTMLElement;
function pageElement(id: 'cmd-palette' | 'cmd-list' | 'slash-menu' | 'toast' | 'env-badge' | 'drop-overlay' | 'link-modal' | 'link-url'): HTMLElement;
function pageElement(id: 'ed-marks' | 'ed-marks-text' | 'ed-tip'): HTMLElement;
function pageElement(id: string): HTMLElement | null {
  return document.getElementById(id);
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

function datasetOf(target: unknown): Readonly<Record<string, unknown>> | undefined {
  if (!isPageRecord(target)) return undefined;
  const dataset = target['dataset'];
  return isPageRecord(dataset) ? dataset : undefined;
}

function i18nParamsFrom(text: string): Readonly<Record<string, unknown>> | undefined {
  const params: unknown = JSON.parse(text);
  return isPageRecord(params) ? params : undefined;
}

export { datasetOf, i18nParamsFrom, isEnabledAndShown, isShownFocusTarget, pageElement };

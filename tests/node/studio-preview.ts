import fs from 'node:fs';
import { runInContext } from 'node:vm';
import { BrowserWindow, type Event, HTMLIFrameElement, type MutationRecord, type Window } from 'happy-dom';
import { vitest } from 'vitest';
import { REPO } from './run.ts';
import { pageDataAt } from './schemas/page-data.ts';
import type { Studio } from './studio-dom.ts';
import { editorOf } from './studio-fields.ts';
import { appStateOf } from './studio-saving.ts';

export type Posted = readonly [message: unknown, origin: unknown];

export interface PreviewTalk {
  readonly appState: Record<string, unknown>;
  readonly srcdoc: () => string;
  readonly stored: () => readonly unknown[][];
  readonly toasts: () => Promise<string[]>;
  readonly posted: () => Posted[];
  readonly render: (markdown: string) => string;
  readonly message: (type: string, extra?: Readonly<Record<string, unknown>>) => Record<string, unknown>;
  readonly from: (payload: unknown, init?: MessageFrom) => boolean;
}

export interface MessageFrom {
  readonly source?: unknown;
  readonly origin?: string;
}

export const readRepo = (rel: string): string => fs.readFileSync(`${REPO}/${rel}`, 'utf-8');
export const previewBridgeSource = (): string => /<script id="pv-bridge" type="text\/plain">([\s\S]*?)<\/script>/.exec(readRepo('packages/cli/studio/index.html'))?.[1] ?? '';
export const storeOfThePreview = (srcdoc: string): unknown => pageDataAt((/data-store="([^"]*)"/.exec(srcdoc)?.[1] ?? '').replace(/&quot;/g, '"').replace(/&amp;/g, '&'), []);

const addedTexts = (record: MutationRecord): (string | null)[] => [...record.addedNodes].map(node => node.textContent);

function toastsShownIn({ view, byId }: Studio): string[] {
  const shown: string[] = [];
  new view.MutationObserver(records => shown.push(...records.flatMap(addedTexts).map(String))).observe(byId('toast'), { childList: true });
  return shown;
}

function previewFrame(studio: Studio): HTMLIFrameElement {
  const frame = studio.byId('pv');
  if (!(frame instanceof HTMLIFrameElement)) throw new TypeError('#pv is not an iframe');
  return frame;
}

function scrollTheEditorHalfway(studio: Studio): void {
  const editorScroller = editorOf(studio).closest('.st-editor');
  if (editorScroller === null) throw new TypeError('the editor has no scroller');
  Object.defineProperties(editorScroller, { scrollHeight: { value: 300 }, clientHeight: { value: 100 } });
  editorScroller.scrollTop = 100;
}

function postedOutsideTheStudio(studio: Studio): () => Posted[] {
  const postMessage = vitest.spyOn(BrowserWindow.prototype, 'postMessage');
  return () => postMessage.mock.calls.filter((_, call) => postMessage.mock.contexts[call] !== studio.view).map(([message, origin]) => [structuredClone(message), origin] as const);
}

function messageEvent(studio: Studio, payload: unknown, init: MessageFrom): Event {
  const event = new studio.view.MessageEvent('message', { 'data': payload, origin: init.origin ?? 'null' });
  Object.defineProperty(event, 'source', { value: 'source' in init ? init.source : previewFrame(studio).contentWindow });
  return event;
}

export function previewTalk(studio: Studio): PreviewTalk {
  scrollTheEditorHalfway(studio);
  const posted = postedOutsideTheStudio(studio);
  const setItem = vitest.spyOn(studio.view.localStorage, 'setItem');
  const shown = toastsShownIn(studio);
  const appState = appStateOf(studio);
  return {
    appState,
    srcdoc: () => previewFrame(studio).srcdoc,
    stored: () => setItem.mock.calls,
    toasts: async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
      return shown;
    },
    posted,
    render(markdown) {
      editorOf(studio).value = markdown;
      studio.call('render');
      return previewFrame(studio).srcdoc;
    },
    message: (type, extra = {}) => ({ dk: 'pv', s: appState['pvSession'], type, ...extra }),
    from: (payload, init = {}) => studio.view.dispatchEvent(messageEvent(studio, payload, init)),
  };
}

const parentAsThePageSeesIt = (view: Window): unknown => runInContext('window.parent', view);

export function runScriptElement(view: Window, source: string, dataset: Readonly<Record<string, string>> = {}): void {
  view.happyDOM.settings.enableJavaScriptEvaluation = true;
  const script = view.document.createElement('script');
  Object.assign(script.dataset, dataset);
  script.textContent = source;
  view.document.body.appendChild(script);
}

export function messageFromTheParent(view: Window, payload: unknown, origin?: string): Event {
  const event = new view.MessageEvent('message', origin === undefined ? { 'data': payload } : { 'data': payload, origin });
  Object.defineProperty(event, 'source', { value: parentAsThePageSeesIt(view) });
  return event;
}

import assert from 'node:assert/strict';
import type { Event, Window } from 'happy-dom';
import { type Mock, test, vitest } from 'vitest';
import { type Studio, newWindow, withStudio } from './studio-dom.ts';
import { type PreviewTalk, messageFromTheParent, previewBridgeSource, previewTalk, runScriptElement, storeOfThePreview } from './studio-preview.ts';
import { propertyOf } from './studio-saving.ts';

interface Links {
  answer: () => unknown;
}

type Desktop = Mock<(command: string) => Promise<unknown>>;

const countOf = (text: string, part: string): number => text.split(part).length - 1;
const scriptAttributesOf = (page: string): string[] => [...page.matchAll(/<script([^>]*)>/g)].map(([, attributes = '']) => attributes).filter(attributes => !/type="application\/json"/.test(attributes));
const postedField = (talk: PreviewTalk, index: number, field: string): unknown => propertyOf(talk.posted().at(index)?.[0], field);

function assertTheScriptsRunByNonce(doc1: string): void {
  const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(doc1);
  assert.ok(csp, 'the preview carries its own CSP');
  assert.equal(countOf(doc1, 'http-equiv="Content-Security-Policy"'), 1, "the page's own hash policy gives way to the preview's nonce policy");
  const scriptSrc = (csp[1] ?? '').split(';').map(part => part.trim()).find(part => part.startsWith('script-src')) ?? '';
  assert.match(scriptSrc, /^script-src 'nonce-[0-9a-f]{32}'$/, 'scripts run by nonce only');
  const nonce = /nonce-([0-9a-f]+)/.exec(scriptSrc)?.[1] ?? '';
  const scripts = scriptAttributesOf(doc1);
  assert.equal(scripts.length, 2, `bridge + page script: ${scripts.join(',')}`);
  for (const attributes of scripts) assert.ok(attributes.includes(`nonce="${nonce}"`), `every script has the nonce: ${attributes}`);
}

function assertThePreviewPageIsSealed(talk: PreviewTalk, doc1: string): void {
  const session1 = String(talk.appState['pvSession']);
  assert.match(session1, /^[0-9a-f]{32}$/, 'per-load session id');
  assertTheScriptsRunByNonce(doc1);
  assert.ok(doc1.includes(`data-session="${session1}"`) && doc1.includes(previewBridgeSource()), 'bridge is injected with the session id');
  assert.ok(doc1.indexOf('Content-Security-Policy') < doc1.indexOf('<style'), 'CSP comes before any content');
}

async function assertOnlyItsOwnFramesMessagesCount(talk: PreviewTalk): Promise<void> {
  const { from, message } = talk;
  from(message('ready'), { source: {} });
  from(message('ready'), { origin: 'http://127.0.0.1:8000' });
  from({ ...message('ready'), s: 'stale' });
  from({ type: 'ready' });
  from('ready');
  for (const stranger of [null, message('link', { href: 'https://example.com' })]) from(stranger, stranger === null ? {} : { source: {} });
  assert.equal(talk.appState['pvLoaded'], false);
  assert.deepEqual(await talk.toasts(), []);
  assert.deepEqual(talk.posted(), []);
}

function assertTheFirstReadyIsAnsweredWithTheScroll(talk: PreviewTalk): void {
  const session1 = talk.appState['pvSession'];
  talk.from(talk.message('ready'));
  assert.equal(talk.appState['pvLoaded'], true);
  assert.deepEqual(talk.posted().map(([message, origin]) => [propertyOf(message, 'type'), propertyOf(message, 's'), origin]), [['scroll', session1, '*']]);
  assert.equal(postedField(talk, 0, 'ratio'), 0.5);
}

function assertTheReadyPreviewIsPatchedNotReloaded(talk: PreviewTalk, doc1: string): void {
  assertTheFirstReadyIsAnsweredWithTheScroll(talk);
  assert.equal(talk.render('# Title\n\n## Features\n\nBody changed'), doc1, 'no reload for a body edit');
  assert.equal(postedField(talk, 1, 'type'), 'patch');
  assert.ok(String(postedField(talk, 1, 'main')).includes('Body changed'));
  assert.ok(doc1.includes('<title>Title</title>') && doc1.includes('data-mins-full="1"'), 'the preview is the page the CLI writes');
  assert.equal(talk.render(`# Title\n\n## Features\n\n${'word '.repeat(700)}`), doc1, 'no reload when only the reading time changes');
  assert.equal(postedField(talk, 2, 'type'), 'patch');
  assert.equal(postedField(talk, 2, 'readtime'), 'data-mins-full="4" data-mins-simple="4">~4 min read');
}

const PREVIEW_LINKS: readonly unknown[] = ['https://example.com/a?b=1#c', 'HTTP://Example.com', 'other.md', 'javascript:alert(1)', 'file:///etc/passwd', 'smb://server/share', 42];

const openedIn = (desktop: Desktop): unknown[][] => desktop.mock.calls.filter(([command]) => command === 'open_external_url');

async function assertOnlyWebLinksOpen(talk: PreviewTalk, desktop: Desktop): Promise<string[]> {
  for (const href of PREVIEW_LINKS) talk.from(talk.message('link', { href }));
  assert.deepEqual(structuredClone(openedIn(desktop)), [
    ['open_external_url', { url: 'https://example.com/a?b=1#c' }],
    ['open_external_url', { url: 'HTTP://Example.com' }],
  ]);
  const toasts = await talk.toasts();
  assert.equal(toasts.length, 4, toasts.join(' | '));
  for (const toast of toasts) assert.ok(toast.includes('画面遷移'), toast);
  toasts.length = 0;
  return toasts;
}

async function assertARefusedWebLinkIsShown(talk: PreviewTalk, links: Links, toasts: readonly string[]): Promise<void> {
  links.answer = () => {
    throw 'ユーザー名やパスワードを含む URL は開けません';
  };
  talk.from(talk.message('link', { href: 'https://user:pw@example.com/' }));
  assert.equal((await talk.toasts()).length, 1);
  assert.ok(toasts[0]?.includes('外部リンクを開けませんでした') && toasts[0].includes('ユーザー名'), toasts[0]);
}

async function assertPreviewLinksOpenOnlyTheWeb(talk: PreviewTalk, desktop: Desktop, links: Links): Promise<void> {
  const toasts = await assertOnlyWebLinksOpen(talk, desktop);
  await assertARefusedWebLinkIsShown(talk, links, toasts);
  assert.match(previewBridgeSource(), /href\.slice\(0, 2049\)/, 'the preview bridge keeps the overflow visible');
  desktop.mockClear();
  toasts.length = 0;
  talk.from(talk.message('link', { href: `https://example.com/${'a'.repeat(2029)}` }));
  await talk.toasts();
  assert.deepEqual(openedIn(desktop), []);
  assert.ok(toasts[0]?.includes('長すぎます'), toasts[0]);
}

const PREVIEW_STORE_MESSAGES: readonly (readonly [string, unknown])[] = [
  ['dk-theme', 'light'], ['dk-chk:srcdoc:Title', '{"cl-1-0":true}'], ['dk-studio-draft', 'pwned'], ['dk-ed-size', '99'],
  ['dk-theme2', 'x'], ['dk-scale', 'x'.repeat(70000)], ['dk-depth', 7],
];

async function assertPreviewSettingsStayInTheSession(talk: PreviewTalk, doc1: string): Promise<void> {
  const session1 = talk.appState['pvSession'];
  for (const [key, value] of PREVIEW_STORE_MESSAGES) talk.from(talk.message('store', { key, value }));
  assert.deepEqual(talk.stored(), [], 'nothing reaches localStorage');
  assert.notEqual(talk.render('# Title\n\n## Features\n\nBody\n\n## More\n\nText'), doc1);
  assert.notEqual(talk.appState['pvSession'], session1);
  assert.equal(talk.appState['pvLoaded'], false);
  assert.deepEqual(storeOfThePreview(talk.srcdoc()), { 'dk-theme': 'light', 'dk-chk:srcdoc:Title': '{"cl-1-0":true}' });
  const toastsBefore = (await talk.toasts()).length;
  talk.from({ ...talk.message('link', { href: 'other.md' }), s: session1 });
  assert.equal((await talk.toasts()).length, toastsBefore, 'messages of the previous page are ignored');
}

function assertOnlyAReadyPreviewIsPosted(talk: PreviewTalk, studio: Studio): void {
  assert.equal(studio.call('postToPreview', { type: 'print' }), false);
  talk.from(talk.message('ready'));
  assert.equal(studio.call('postToPreview', { type: 'print' }), true);
  assert.equal(postedField(talk, -1, 'type'), 'print');
}

const previewMessagesAreCheckedAndNarrow = (desktop: Desktop, links: Links) => async (studio: Studio): Promise<void> => {
  const talk = previewTalk(studio);
  const doc1 = talk.render('# Title\n\n## Features\n\nBody');
  assertThePreviewPageIsSealed(talk, doc1);
  await assertOnlyItsOwnFramesMessagesCount(talk);
  assertTheReadyPreviewIsPatchedNotReloaded(talk, doc1);
  await assertPreviewLinksOpenOnlyTheWeb(talk, desktop, links);
  await assertPreviewSettingsStayInTheSession(talk, doc1);
  assertOnlyAReadyPreviewIsPosted(talk, studio);
};

test('studio preview messages are checked and narrow', async () => {
  const links: Links = { answer: () => true };
  const desktop: Desktop = vitest.fn(async (command: string) => (command === 'open_external_url' ? links.answer() : null));
  await withStudio({ languages: ['ja'], desktop }, previewMessagesAreCheckedAndNarrow(desktop, links));
});

function patchFromTheParent(view: Window): Event {
  return messageFromTheParent(view, { dk: 'studio', s: 'S', type: 'patch', main: '<p>x</p>', readtime: 'data-mins-full="4" data-mins-simple="2">約 4 分で読めます' });
}

function bridgePatchingTheReadingTime(depth: string | null): Record<string, unknown> {
  const view = newWindow();
  const depthAttribute = depth ? ` data-depth="${depth}"` : '';
  view.document.write(`<!DOCTYPE html><html lang="ja"${depthAttribute}><head><title>T</title></head><body><header class="dk-header"><span class="dk-readtime" data-mins-full="9" data-mins-simple="3">約 9 分で読めます</span></header><main class="dk-main"></main></body></html>`);
  runScriptElement(view, previewBridgeSource(), { session: 'S', store: '{}' });
  view.dispatchEvent(patchFromTheParent(view));
  const readTime = view.document.querySelector('.dk-readtime');
  const shown = { dataset: { ...(readTime instanceof view.HTMLElement ? readTime.dataset : {}) }, textContent: readTime?.textContent, main: view.document.querySelector('main')?.innerHTML };
  void view.happyDOM.close();
  return shown;
}

test('the preview bridge patches the reading time for the depth shown issue 52', () => {
  assert.deepEqual(bridgePatchingTheReadingTime(null), { dataset: { minsFull: '4', minsSimple: '2' }, textContent: '約 4 分で読めます', main: '<p>x</p>' });
  assert.deepEqual(bridgePatchingTheReadingTime('simple'), { dataset: { minsFull: '4', minsSimple: '2' }, textContent: '約 2 分で読めます', main: '<p>x</p>' });
});

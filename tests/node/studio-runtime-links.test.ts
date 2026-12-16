import assert from 'node:assert/strict';
import { type Mock, test, vitest } from 'vitest';
import { liveRecord } from './schemas/studio-values.ts';
import { type DesktopInvoke, type Studio, withStudio } from './studio-dom.ts';
import { editorOf } from './studio-fields.ts';
import { appStateOf, propertyOf } from './studio-saving.ts';

interface Confirming {
  answer: boolean;
}

type WindowOpen = Mock<(...args: unknown[]) => null>;

const REFUSED_PREVIEW_LINKS = ['../../etc/passwd.md', '/work/docs/README.md', 'missing.md', 'notes.txt', 'file:///etc/x.md', 'C:/x.md', '%2e%2e/%2e%2e/x.md', ''];

function workspaceAt(studio: Studio, separator: string): (...parts: string[]) => string {
  const root = separator === '/' ? '/work/docs' : 'C:\\work\\docs';
  const pathOf = (...parts: string[]): string => [root, ...parts].join(separator);
  appStateOf(studio)['workspaceRoot'] = root;
  studio.call('renderSidebar', [
    { name: 'README.md', path: pathOf('README.md') },
    { name: 'guide/intro.md', path: pathOf('guide', 'intro.md') },
    { name: 'guide/setup.markdown', path: pathOf('guide', 'setup.markdown') },
  ], 'docs');
  studio.call('setDocument', { name: 'intro.md', path: pathOf('guide', 'intro.md'), text: '# Intro' });
  return pathOf;
}

async function assertWorkspaceLinksOpen(studio: Studio, reads: string[], separator: string): Promise<(...parts: string[]) => string> {
  const appState = appStateOf(studio);
  const pathOf = workspaceAt(studio, separator);
  reads.length = 0;
  assert.strictEqual(await studio.call('openPreviewLink', '../README.md#install'), true, separator);
  assert.deepStrictEqual(reads, [pathOf('README.md')]);
  assert.strictEqual(appState['currentPath'], pathOf('README.md'));
  assert.strictEqual(await studio.call('openPreviewLink', 'guide/setup.markdown'), true, separator);
  assert.strictEqual(await studio.call('openPreviewLink', './../guide/./intro.md'), true, separator);
  assert.strictEqual(appState['currentPath'], pathOf('guide', 'intro.md'));
  return pathOf;
}

async function assertOtherLinksAreRefused(studio: Studio, reads: string[]): Promise<void> {
  reads.length = 0;
  for (const bad of REFUSED_PREVIEW_LINKS) assert.strictEqual(await studio.call('openPreviewLink', bad), false, `must refuse ${bad}`);
  assert.deepStrictEqual(reads, [], 'nothing outside the workspace list is read');
}

async function assertAnUnsavedDocumentStaysUnlessConfirmed(studio: Studio, confirming: Confirming, intro: string): Promise<void> {
  editorOf(studio).value = '# Changed';
  studio.call('markDirty', true);
  confirming.answer = false;
  assert.strictEqual(await studio.call('openPreviewLink', 'setup.markdown'), false);
  assert.strictEqual(appStateOf(studio)['currentPath'], intro);
  confirming.answer = true;
  studio.call('markDirty', false);
}

async function assertPreviewLinksOpenWorkspaceMarkdownOnly(studio: Studio, reads: string[], confirming: Confirming): Promise<void> {
  for (const separator of ['/', '\\']) {
    const pathOf = await assertWorkspaceLinksOpen(studio, reads, separator);
    await assertOtherLinksAreRefused(studio, reads);
    await assertAnUnsavedDocumentStaysUnlessConfirmed(studio, confirming, pathOf('guide', 'intro.md'));
  }
  appStateOf(studio)['workspaceFiles'] = [];
  assert.strictEqual(await studio.call('openPreviewLink', 'README.md'), false);
}

test('studio preview links to workspace markdown open in studio', async () => {
  const reads: string[] = [];
  const confirming: Confirming = { answer: true };
  const desktop: DesktopInvoke = async (command, args) => {
    if (command === 'read_text_file') {
      const path = String(propertyOf(args, 'path'));
      reads.push(path);
      return `# ${path}`;
    }
    return command === 'confirm_discard_unsaved' ? confirming.answer : null;
  };
  await withStudio({ desktop }, async studio => assertPreviewLinksOpenWorkspaceMarkdownOnly(studio, reads, confirming));
});

const EXTERNAL_URLS_CHECKED_LIKE_THE_DESKTOP_DOES: readonly (readonly [string, string])[] = [
  ['https://example.com', 'https://example.com/'],
  ['HTTP://Example.COM/a?b=1#c', 'http://example.com/a?b=1#c'],
  ['https://\u0430pple.com/x', 'https://xn--pple-43d.com/x'],
  ['https://例え.テスト/資料', 'https://xn--r8jz45g.xn--zckzah/%E8%B3%87%E6%96%99'],
  ['https://ex%61mple.com/', 'https://example.com/'],
];
const EXTERNAL_URLS_REFUSED_WITH_THEIR_REASON: readonly (readonly [string, string])[] = [
  ['', '空'],
  ['javascript:alert(1)', 'http'],
  ['file:///etc/passwd', 'http'],
  ['smb://server/share', 'http'],
  ['data:text/html,x', 'http'],
  ['https:example.com', 'http'],
  ['http:///example.com', '接続先'],
  ['https://', '接続先'],
  ['https://user:pass@example.com/', 'ユーザー名'],
  ['https://example.com@evil.example/', 'ユーザー名'],
  ['https://example.com/\r\nx', '見えない'],
  ['https://example.com/a b', '見えない'],
  ['https://example.com/\u202Egpj.exe', '見えない'],
  ['https://exa\u200Bmple.com/', '見えない'],
  ['https://example.com\\@evil.example/', '見えない'],
  ['https://example.com/' + 'a'.repeat(2029), '長すぎ'],
  ['https://example.com/' + '資'.repeat(600), '長すぎ'],
];

const checkExternalUrl = (studio: Studio, url: string): Record<string, unknown> => liveRecord(structuredClone(studio.call('checkExternalUrl', url)), 'checkExternalUrl');
const linkModalIsOpen = (studio: Studio): boolean => studio.byId('link-modal').classList.contains('open');

function assertARefusedUrlIsShownAndNotAsked(studio: Studio, raw: string, why: string): void {
  const toast = studio.byId('toast');
  const checked = checkExternalUrl(studio, raw);
  assert.ok(String(checked['error'] ?? '').includes(why), `${JSON.stringify(raw.slice(0, 40))} -> ${JSON.stringify(checked)}`);
  toast.textContent = '';
  studio.call('openExternalLink', raw);
  assert.ok(toast.textContent.includes('外部リンクを開けませんでした'), toast.textContent);
  assert.strictEqual(linkModalIsOpen(studio), false, raw.slice(0, 40));
}

function assertUrlsAreCheckedLikeTheDesktop(studio: Studio): void {
  for (const [raw, want] of EXTERNAL_URLS_CHECKED_LIKE_THE_DESKTOP_DOES) assert.deepStrictEqual(checkExternalUrl(studio, raw), { url: want }, raw);
  for (const [raw, why] of EXTERNAL_URLS_REFUSED_WITH_THEIR_REASON) assertARefusedUrlIsShownAndNotAsked(studio, raw, why);
  assert.strictEqual(String(checkExternalUrl(studio, `https://example.com/${'a'.repeat(2028)}`)['url']).length, 2048);
}

function assertTheModalAsksAbout(studio: Studio, raw: string, shown: string): void {
  studio.call('openExternalLink', raw);
  assert.strictEqual(linkModalIsOpen(studio), true);
  assert.strictEqual(studio.byId('link-url').textContent, shown);
}

function assertOneQuestionAtATime(studio: Studio): void {
  const toast = studio.byId('toast');
  const shown = (): string => studio.byId('link-url').textContent;
  assertTheModalAsksAbout(studio, 'https://\u0430pple.com/x', 'https://xn--pple-43d.com/x');
  toast.textContent = '';
  studio.call('openExternalLink', 'https://other.example/');
  assert.strictEqual(shown(), 'https://xn--pple-43d.com/x');
  assert.ok(toast.textContent.includes('確認'), toast.textContent);
  studio.click(studio.byId('link-cancel'));
  assert.strictEqual(linkModalIsOpen(studio), false);
}

function assertOnlyAConfirmedLinkOpens(studio: Studio, open: WindowOpen): void {
  studio.call('openExternalLink', 'https://example.com/esc');
  studio.key('Escape', { keyCode: 27 });
  assert.strictEqual(linkModalIsOpen(studio), false);
  assert.deepStrictEqual(open.mock.calls, []);
  studio.call('openExternalLink', 'https://example.com/a?b=1#c');
  studio.click(studio.byId('link-open'));
  assert.strictEqual(linkModalIsOpen(studio), false);
  assert.deepStrictEqual(open.mock.calls, [['https://example.com/a?b=1#c', '_blank', 'noopener,noreferrer']]);
  studio.click(studio.byId('link-open'));
  assert.strictEqual(open.mock.calls.length, 1);
}

test('studio external links ask before a new tab in the browser host', async () => {
  const open: WindowOpen = vitest.fn(() => null);
  await withStudio({ languages: ['ja-JP'], host: { open } }, studio => {
    assertUrlsAreCheckedLikeTheDesktop(studio);
    assertOneQuestionAtATime(studio);
    assertOnlyAConfirmedLinkOpens(studio, open);
  });
});

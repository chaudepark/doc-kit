import assert from 'node:assert/strict';
import fs from 'node:fs';
import { HTMLIFrameElement } from 'happy-dom';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { range, scratchDir } from './compiler-spec-support.ts';
import { dockit } from './run.ts';
import { type Studio, withStudio } from './studio-dom.ts';
import { editorOf } from './studio-fields.ts';
import { appStateOf } from './studio-saving.ts';

interface StatusBar {
  readonly status: string;
  readonly header: string;
  readonly full: string;
  readonly simple: string;
}

const STATUS_BAR_DOCS: Readonly<Record<string, string>> = {
  english: '# Plan\n\n' + range(0, 10).map(() => Array(30).fill('alpha').join(' ')).join('\n\n') + '\n',
  japanese: '# 計画\n\n' + range(0, 10).map(() => '読みやすい文章です。'.repeat(8)).join('\n\n') + '\n',
  deep: '---\ndepth: simple\n---\n# Deep\n\nShort intro.\n\n:::deep More\n' + Array(440).fill('beta').join(' ') + '\n:::\n',
};

const minutesInTheStudioStatusBar = (shown: StatusBar | undefined): number => Number(/· 約 (\d+) 分$/.exec(shown?.status ?? '')?.[1]);

function readingTimeDockitHtmlPutsInThePageHeader(markdown: string): string | undefined {
  const dir = scratchDir();
  fs.writeFileSync(`${dir}/doc.md`, markdown);
  const cli = dockit(['html', `${dir}/doc.md`, '-o', `${dir}/doc.html`]);
  assert.equal(cli.code, 0, cli.stderr);
  return /<span class="dk-readtime"[^>]*>([^<]*)<\/span>/.exec(fs.readFileSync(`${dir}/doc.html`, 'utf-8'))?.[1];
}

const READING_TIME_IN_THE_HEADER = /<span class="dk-readtime" data-mins-full="(\d+)" data-mins-simple="(\d+)">([^<]*)<\/span>/;

function statusBarShown(studio: Studio): StatusBar {
  const [, full = '', simple = '', header = ''] = READING_TIME_IN_THE_HEADER.exec(String(appStateOf(studio)['lastHtml'])) ?? [];
  return { status: studio.byId('stat-count').textContent, header, full, simple };
}

function pickDepth(studio: Studio, value: string): void {
  const store = { dk: 'pv', s: appStateOf(studio)['pvSession'], type: 'store', key: 'dk-depth', value };
  const event = new studio.view.MessageEvent('message', { origin: 'null', 'data': store });
  const frame = studio.byId('pv');
  assert.ok(frame instanceof HTMLIFrameElement, '#pv is an iframe');
  Object.defineProperty(event, 'source', { value: frame.contentWindow });
  studio.view.dispatchEvent(event);
}

function statusBarsOf(studio: Studio): Map<string, StatusBar> {
  const out = new Map<string, StatusBar>();
  for (const [name, markdown] of Object.entries(STATUS_BAR_DOCS)) {
    editorOf(studio).value = markdown;
    studio.call('render');
    out.set(name, statusBarShown(studio));
  }
  pickDepth(studio, 'full');
  out.set('deepAfterPickingFull', statusBarShown(studio));
  pickDepth(studio, 'simple');
  out.set('deepAfterPickingSimple', statusBarShown(studio));
  return out;
}

const studioStatusBars = async (): Promise<Map<string, StatusBar>> => withStudio({ languages: ['ja'], desktop: async () => null }, statusBarsOf);

describe('the status bar shows the reading time the page header shows issue 128', () => {
  const studio = new Map<string, StatusBar>();
  beforeAll(async () => {
    for (const [name, shown] of await studioStatusBars()) studio.set(name, shown);
  });
  for (const [name, markdown] of Object.entries(STATUS_BAR_DOCS)) {
    test(name, () => {
      assert.equal(studio.get(name)?.header, readingTimeDockitHtmlPutsInThePageHeader(markdown));
      assert.equal(minutesInTheStudioStatusBar(studio.get(name)), Number(/\d+/.exec(studio.get(name)?.header ?? '')?.[0]), JSON.stringify(studio.get(name)));
    });
  }
  afterAll(() => {
    const deep = studio.get('deep');
    assert.deepEqual([minutesInTheStudioStatusBar(studio.get('english')), minutesInTheStudioStatusBar(studio.get('japanese'))], [2, 2]);
    assert.equal(deep?.header, `~${deep?.simple} min read`);
    assert.ok(Number(deep?.simple) < Number(deep?.full));
    assert.equal(minutesInTheStudioStatusBar(studio.get('deepAfterPickingFull')), Number(deep?.full));
    assert.equal(minutesInTheStudioStatusBar(studio.get('deepAfterPickingSimple')), Number(deep?.simple));
  });
});

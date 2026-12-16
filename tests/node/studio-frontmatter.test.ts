import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { buildMarkdownFile } from '../../packages/cli/cli/page.ts';
import { compileMd, splitFrontmatter } from '../../packages/cli/studio/js/compiler.ts';
import { temporaryDirectory } from './run.ts';
import { liveRecord } from './schemas/studio-values.ts';
import { shippedStudioCompiler } from './studio-dom.ts';

type FrontmatterCase = readonly [source: string, meta: Readonly<Record<string, string>>, body: string];

const studioCompiler = shippedStudioCompiler();

const FRONTMATTER_CASES: Readonly<Record<string, FrontmatterCase>> = {
  comments: [
    '---\ntoc: auto      # auto (>= 2 H2s) | true | false\ndepth: simple # simple | full\n' +
      'title: "Hash # inside" # note\nurl: https://x.y/a#frag\nlead: \'one\'   # c\n---\nBody\n',
    { toc: 'auto', depth: 'simple', title: 'Hash # inside', url: 'https://x.y/a#frag', lead: 'one' },
    'Body\n',
  ],
  trailing_text_on_fence: ['---\ntitle: T\n--- trailing\nBody\n', {}, '---\ntitle: T\n--- trailing\nBody\n'],
  closing_fence_with_spaces: ['---\ntitle: T\n---  \nBody\n', { title: 'T' }, 'Body\n'],
  empty: ['---\n---\nBody\n', {}, 'Body\n'],
  rules_around_prose: ['---\n\nIntro\n\n---\n\nBody\n', {}, '---\n\nIntro\n\n---\n\nBody\n'],
};

function assertTheCliPageReadsFrontmatterWithComments(): void {
  const source = `${temporaryDirectory()}/fm.md`;
  fs.writeFileSync(source, (FRONTMATTER_CASES['comments']?.[0] ?? '') + '\n## A\n\nx\n\n## B\n\n:::deep\nmore\n:::\n');
  const page = buildMarkdownFile(source, { kitCss: '' });
  assert.ok(page.includes('class="dk-toc"'), 'toc: auto with a comment still shows the TOC');
  assert.ok(page.includes('data-depth="simple"'), 'depth: simple with a comment still opens simple');
}

describe('frontmatter parses alike in both compilers drops trailing comments closes only on a whole dash line and skips prose issue 63', () => {
  const fromStudio = new Map<string, Record<string, unknown>>();
  beforeAll(() => {
    for (const [name, [source]] of Object.entries(FRONTMATTER_CASES)) fromStudio.set(name, liveRecord(studioCompiler.splitFrontmatter(source), 'splitFrontmatter'));
  });
  for (const [name, [source, meta, body]] of Object.entries(FRONTMATTER_CASES)) {
    test(name, () => {
      const cli = splitFrontmatter(source);
      assert.deepEqual([cli.meta, cli.body], [meta, body], 'cli');
      assert.deepEqual([fromStudio.get(name)?.['meta'], fromStudio.get(name)?.['body']], [meta, body], 'studio');
    });
  }
  afterAll(() => {
    assertTheCliPageReadsFrontmatterWithComments();
    assert.deepEqual(compileMd('---\ntoc: maybe\ndepth: deep\n---\nx\n').warnings, [
      { line: 2, message: 'frontmatter toc: "maybe" is not auto, true or false' },
      { line: 3, message: 'frontmatter depth: "deep" is not simple or full' },
    ]);
  });
});

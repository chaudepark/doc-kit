import assert from 'node:assert/strict';
import path from 'node:path';
import { expect, test } from 'vitest';
import { ENHANCE_JS, PREVIEW_RELOAD_SCRIPT, localImageReader } from '../../packages/cli/cli/page.ts';
import { compileMd } from '../../packages/cli/studio/js/compiler.ts';
import { CORPUS } from './harness.ts';
import { type Digest, KITCHEN_SINK, SPEC_DIR, corpusMarkdownIn, digest, range, readCorpus, withoutAssets } from './compiler-spec-support.ts';

type CompileOptions = NonNullable<Parameters<typeof compileMd>[2]>;

interface PageAndWarnings {
  readonly page: string;
  readonly warnings: string;
}

const JA_PROSE = 'この文書は日本語で書かれています。読みやすさを確かめるための段落です。';
const DOCUMENTS_AROUND_THE_BODY: Readonly<Record<string, string>> = {
  'no-heading.md': 'no heading at all, so the file name is the title\n',
  'a.b.md': 'Only the last suffix leaves the file name.\n',
  'quoted.md': '---\ntitle: "It\'s <b> & \'q\'"\nlead: \'one\' & "two" <i>\nbadge: B&<\n---\n\n## One\n\na\n\n## Two\n\nb\n',
  'toc-forced.md': '---\ntoc: TRUE\n---\n# Head\n\n## Only one section\n\nx\n',
  'toc-off.md': '---\ntoc: no\n---\n## a\n\nx\n\n## b\n\ny\n',
  'toc-empty.md': '---\ntoc:\n---\n## a\n\nx\n\n## b\n\ny\n',
  'lang-and-depth.md': '---\nlang: ja\ndepth: Simple\n---\n\n# Deep\n\n## One\n\nx\n\n:::deep\n' + 'word '.repeat(700) + '\n:::\n\n## Two\n\ny\n',
  'depth-without-deep.md': '---\ndepth: simple\n---\n\n## One\n\nx\n\n## Two\n\ny\n',
  'lang-fr.md': '---\nlang: fr\n---\n\n# Bonjour\n\n## Un\n\nx\n\n## Deux\n\ny\n',
  'views.md': ':::home\nwelcome\n:::\n\n:::view Getting Started\n## Start here &amp; <go>\n\nx\n:::\n\n:::view b\ntext\n:::\n\n## Other\n\n## Other2\n',
  'glossary-ja.md': '# 用語\n\n:::glossary\n- API: 部品同士をつなぐ約束ごと\n- 差分|diff: 変更の前後の違い\n:::\n\n## 使い方\n\nAPI と差分の説明。' + JA_PROSE.repeat(40) + '\n\n## 注意\n\n[言葉]{tip="説明 & <b>"}\n',
  'tip-only.md': '# Tip\n\nA [word]{tip="its meaning"} here.\n',
  'references.md': '# T &amp; &eacute;\n\n## Caf&eacute; it\'s "q" <x>\n\nOpen ?w=1&deg=90&copy=2 and &copy 2026.\n\n## B\n\n### Sub &lt;3\n\ntext\n',
  'code-and-comments.md': '# Code\n\n<!-- a comment with many words that are not read -->\n\n```python\n' + 'x = 1\n'.repeat(400) + '```\n\nInline `code words here` and prose.\n',
};

test('studio writes the page the cli writes around the body issue 52', () => {
  const pages = Object.entries(DOCUMENTS_AROUND_THE_BODY).map(([name, markdown]) => [name, digest(withoutAssets(compileMd(markdown, name, { kitCss: '/* kit */', kitJs: ENHANCE_JS }).fullHtml))] as const);
  expect(Object.fromEntries(pages)).toMatchSnapshot();
});

const repositoryDocumentsInTheCorpus = (): string[] => [...corpusMarkdownIn('docs'), ...corpusMarkdownIn('showcase'), 'src/sample.md', 'README.md', KITCHEN_SINK, ...corpusMarkdownIn(SPEC_DIR)].sort();

function bodyAndPageTheCliWrites(rel: string): { body: Digest; page: Digest } {
  const page = compileMd(readCorpus(rel), path.basename(rel), { kitCss: '', kitJs: ENHANCE_JS, readLocalImage: localImageReader(path.dirname(`${CORPUS}/${rel}`)) });
  return { body: digest(page.bodyHtml), page: digest(withoutAssets(page.fullHtml)) };
}

test('studio js gives the frozen reference output on the repository documents', () => {
  const outputs = repositoryDocumentsInTheCorpus().map(rel => [rel, bodyAndPageTheCliWrites(rel)] as const);
  expect(Object.fromEntries(outputs)).toMatchSnapshot();
});

const PNG = Buffer.concat([Buffer.from('\u0089PNG\r\n\u001a\n', 'latin1'), Buffer.from(range(0, 40))]);
const PAGE_OPTION_IMAGES = new Map<string, Buffer>([
  ['pic.png', PNG],
  ['safe.svg', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>\n')])],
  ['unsafe.svg', Buffer.from('<svg onload="x()"><rect/></svg>')],
  ['fake.png', Buffer.from('not an image at all')],
]);
const BOOK_MD = '# Book\n\n## One\n\nSee [two](two.md#top), [three](three.md) and [away](../x.md).\n\n'
  + '![a pic](pic.png)\n\n![](safe.svg)\n\n![bad svg](unsafe.svg)\n\nInline ![i](pic.png) and ![f](fake.png) and ![m](missing.png).\n\n'
  + '### Cards\n\n:::cards\n### [Two](two.md)\ntext\n:::\n\n## Two\n\nend\n';
const BOOK_FILES = { 'two.md': 'two.html', 'one.md': 'index.html' };
const BOOK_NAV = '<nav class="dk-book" aria-label="Chapters"><span></span><a href="two.html">Two →</a></nav>';
const PAGE_OPTION_VARIANTS: Readonly<Record<string, CompileOptions>> = {
  book: { bookFiles: BOOK_FILES, bookNav: BOOK_NAV },
  print: { enableToc: false },
  preview: { reloadScript: PREVIEW_RELOAD_SCRIPT },
};

function readPageOptionImage(target: string): { bytes: Uint8Array; text: () => string } | null {
  const image = PAGE_OPTION_IMAGES.get(target);
  if (image === undefined) return null;
  const bytes = Uint8Array.from(image);
  return { bytes, text: () => new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
}

function pageAndWarningsOf(options: CompileOptions): PageAndWarnings {
  const page = compileMd(BOOK_MD, 'one.md', { ...options, readLocalImage: readPageOptionImage, kitCss: '/* kit */', kitJs: ENHANCE_JS });
  return { page: page.fullHtml, warnings: page.warnings.map(warning => `dockit: warning: one.md:${warning.line}: ${warning.message}\n`).join('') };
}

test('node imports the compiler module and writes the cli page for every page option issue 132', () => {
  const pages = Object.fromEntries(Object.entries(PAGE_OPTION_VARIANTS).map(([variant, options]) => [variant, pageAndWarningsOf(options)] as const));
  assert.ok(pages['book']?.page.includes('data:image/png;base64,'), 'the fixture embeds a local image');
  assert.ok(pages['book']?.warnings.includes('fake.png'), 'the fixture refuses a file that is not an image');
  const digests = Object.entries(pages).map(([variant, { page, warnings }]) => [variant, { page: digest(withoutAssets(page)), warnings }] as const);
  expect(Object.fromEntries(digests)).toMatchSnapshot();
});

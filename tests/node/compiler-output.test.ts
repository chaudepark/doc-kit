import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'vitest';
import { checkPageHtml } from '../../packages/cli/cli/check.ts';
import { loadKitCss } from '../../packages/cli/cli/css.ts';
import { buildMarkdownFile, localImageReader } from '../../packages/cli/cli/page.ts';
import { compileMd } from '../../packages/cli/studio/js/compiler.ts';
import { countOf, readUtf8, wrapBody } from './compiler-pages.ts';
import { REPO, dockit, temporaryDirectory } from './run.ts';
import { pageDataAt } from './schemas/page-data.ts';

const PNG_HEADER = '\u0089PNG\r\n\u001a\n\u0000\u0000\u0000\rIHDR';

test('asset inlining svg and png', () => {
  const dir = temporaryDirectory('dockit-compiler-');
  fs.writeFileSync(`${dir}/diag.svg`, '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>');
  const minimalPngHeader = Buffer.from(PNG_HEADER, 'latin1');
  fs.writeFileSync(`${dir}/dot.png`, minimalPngHeader);
  fs.writeFileSync(`${dir}/doc.md`, '# Assets\n\n![Diagram](diag.svg)\n\n![Dot](dot.png)\n');
  const result = dockit(['html', `${dir}/doc.md`, '-o', `${dir}/doc.html`]);
  assert.equal(result.code, 0, result.stderr);
  const built = readUtf8(`${dir}/doc.html`);
  assert.ok(built.includes('<svg viewBox='));
  assert.ok(built.includes('data:image/png;base64,'));
});

test('images embed the same on runtimes without Uint8Array toBase64, such as Node 24 and older WebViews', () => {
  const dir = temporaryDirectory('dockit-compiler-');
  const bytes = Buffer.from(PNG_HEADER + '\u00ff'.repeat(70000), 'latin1');
  fs.writeFileSync(`${dir}/dot.png`, bytes);
  const native: unknown = Reflect.get(Uint8Array.prototype, 'toBase64');
  Reflect.deleteProperty(Uint8Array.prototype, 'toBase64');
  try {
    const body = compileMd('# Assets\n\n![Dot](dot.png)\n', 'doc.md', { readLocalImage: localImageReader(dir) }).bodyHtml;
    assert.ok(body.includes(`data:image/png;base64,${bytes.toString('base64')}"`));
  } finally {
    Object.defineProperty(Uint8Array.prototype, 'toBase64', { value: native, writable: true, configurable: true });
  }
});

function assertEscapedOnceInThePage(out: string): void {
  assert.ok(out.includes('<title>Q&amp;A &lt;Guide&gt; &amp; more</title>'));
  assert.ok(out.includes('<a href="#r-d-plans">R&amp;D plans</a>'), 'the TOC entry');
  assert.ok(out.includes('aria-label="Link to R&amp;D plans"'));
  assert.ok(out.includes('<p>AT&amp;T &copy; and a bare &amp; here.</p>'));
  assert.ok(out.includes('href="https://example.com/s?a=1&amp;b=2"'));
}

test('text is escaped exactly once on every path and entity references pass through issue 61', () => {
  const markdown = '# Q&A <Guide> &amp; more\n\n' + '## R&D plans\n\nAT&amp;T &copy; and a bare & here.\n\n' + '## Two\n\n[R&D]{tip="A & B <c>"} [q](https://example.com/s?a=1&b=2)\n';
  const source = `${temporaryDirectory('dockit-compiler-')}/esc.md`;
  fs.writeFileSync(source, markdown);
  const out = buildMarkdownFile(source, { kitCss: loadKitCss() });
  for (const twice of ['&amp;amp;', '&amp;lt;', '&amp;copy;']) assert.ok(!out.includes(twice), twice);
  assertEscapedOnceInThePage(out);
  const island = /<script id="dk-data" type="application\/json">(.*?)<\/script>/.exec(out)?.[1] ?? '';
  assert.equal(pageDataAt(island, ['search', 0, 'title']), 'R&D plans');
  assert.equal(pageDataAt(island, ['search', 0, 'sub']), 'AT&T © and a bare & here.');
  assert.deepEqual(pageDataAt(island, ['terms', 'tip-1']), { title: 'R&D', desc: 'A & B <c>', href: '' });
});

test('directive inside a code fence is code and unknown unclosed or stray directives warn issue 66', () => {
  const markdown = ':::note Close\n```md\n:::\n```\nafter the fence\n:::\n\n' + ':::warnning Typo\nbody\n:::\n\n' + 'para\n:::\npara\n\n' + ':::deep Never closed\n## Hidden\n';
  const page = compileMd(markdown, '', { readLocalImage: localImageReader(REPO) });
  assert.ok(page.bodyHtml.includes('<pre><code>:::</code></pre></div>\n<p>after the fence</p></div>'));
  assert.deepEqual(page.warnings, [
    { line: 8, message: 'unknown directive :::warnning: its title is dropped and its body is shown as plain blocks' },
    { line: 13, message: "a ':::' line closes no directive: it is shown as text" },
    { line: 16, message: ':::deep is never closed: it runs to the end of the document' },
  ]);
});

function buildTheHeadingPages(kit: string): { page: string; japanese: string } {
  const source = `${temporaryDirectory('dockit-compiler-')}/h.md`;
  fs.writeFileSync(source, ':::tldr\n- a\n:::\n\n# Real Title\n\n## All\n\nx\n\n## dk-search\n\ny\n');
  const page = buildMarkdownFile(source, { kitCss: kit });
  fs.writeFileSync(source, '# 見出し\n\n## 設定する\n\n本文です。\n');
  return { page, japanese: buildMarkdownFile(source, { kitCss: kit }) };
}

test('headings lift the first h1 avoid page ids and speak the page language issue 67', () => {
  const kit = loadKitCss();
  const { page, japanese } = buildTheHeadingPages(kit);
  assert.equal(countOf(page, '<h1'), 1, 'the first H1 becomes the page title, once');
  assert.ok(page.includes('<title>Real Title</title>'));
  assert.match(page, /<header class="dk-header">[^\n]*<h1>Real Title<\/h1>/);
  for (const heading of ['<h2 id="all-2">', '<h2 id="dk-search-2">']) assert.ok(page.includes(heading), heading);
  assert.deepEqual(checkPageHtml(page, kit), []);
  assert.ok(japanese.includes('aria-label="設定するへのリンク"'));
  const duplicate = wrapBody('<p id="x">a</p><p id="x">b</p>', kit);
  assert.deepEqual(checkPageHtml(duplicate, kit), ['duplicate id: x (line 17)']);
});

test('a linked card whose body has its own link stays one card and keeps both links issue 152', () => {
  const kit = loadKitCss();
  const source = `${temporaryDirectory('dockit-compiler-')}/cards.md`;
  fs.writeFileSync(source, '# Cards\n\n:::cards 3\n### [Syntax guide](syntax.en.html)\nEvery directive with an example. [日本語版](syntax.html)\n\n### [Showcase](showcase/index.html)\nExample pages.\n:::\n');
  const page = buildMarkdownFile(source, { kitCss: kit });
  const grid = page.slice(page.indexOf('<div class="dk-cards">'), page.indexOf('</main>'));
  assert.doesNotMatch(grid, /<a\b(?:(?!<\/a>)[\s\S])*<a\b/, 'no link inside a link');
  assert.ok(grid.includes('<div class="dk-card"><h3 class="dk-card-title"><a href="syntax.en.html">Syntax guide</a></h3><p>Every directive with an example. <a href="syntax.html">日本語版</a></p></div>'), grid);
  assert.ok(grid.includes('<a class="dk-card" href="showcase/index.html">'), 'a card with no link in its body is still one link');
  assert.deepEqual(checkPageHtml(page, kit), []);
});

test('the page check flags a link inside a link, with its line issue 152', () => {
  const kit = loadKitCss();
  const nested = wrapBody('<p><a href="https://example.com/a">a <a href="https://example.com/b">b</a> c</a></p>', kit);
  const problems = checkPageHtml(nested, kit);
  assert.equal(problems.length, 1, problems.join('\n'));
  assert.match(problems[0] ?? '', /^a link inside a link .*\(line 17\)/);
  assert.deepEqual(checkPageHtml(wrapBody('<p><a href="https://example.com/a">a</a> <a href="https://example.com/b">b</a></p>', kit), kit), []);
});

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { test } from 'vitest';
import { parseHtml } from '../../packages/cli/cli/html-parser.ts';
import { AGENT_BRIEF } from '../../packages/cli/cli/findings.ts';
import { compileMd, splitFrontmatter } from '../../packages/cli/studio/js/compiler.ts';
import { RUNBOOK_MD, assertDockitFails, readUtf8, writeExecutable } from './gate-fixtures.ts';
import { DOCKIT_JS, type DockitRun, REPO, dockit, temporaryDirectory } from './run.ts';
import { browserArguments } from './schemas/browser-log.ts';
import { environmentOver } from './schemas/run-environment.ts';

const NO_BROWSER_ANYWHERE = `import fs from 'node:fs';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const hidden = p => typeof p === 'string' && (p.startsWith('/Applications/') || p.startsWith('C:\\\\'));
const missing = p => Object.assign(new Error('ENOENT: ' + p), { code: 'ENOENT', syscall: 'stat', path: p });
const { existsSync, statSync, accessSync } = fs;
fs.existsSync = p => !hidden(p) && existsSync(p);
fs.statSync = (p, options) => { if (hidden(p)) throw missing(p); return statSync(p, options); };
fs.accessSync = (p, mode) => { if (hidden(p)) throw missing(p); return accessSync(p, mode); };
const refuse = () => { throw new Error('a test must never start a browser'); };
childProcess.spawnSync = refuse;
childProcess.spawn = refuse;
childProcess.execFileSync = refuse;
childProcess.execFile = refuse;
syncBuiltinESMExports();
`;

const headingIds = (bodyHtml: string): string[] => [...bodyHtml.matchAll(/<h2 id="([^"]*)"/g)].map(found => found[1] ?? '');

function stubBrowser(dir: string, logFile: string): string {
  return writeExecutable(`${dir}/stub-browser.mjs`, `#!${process.execPath}
import fs from 'node:fs';
const argv = process.argv.slice(2);
fs.writeFileSync(${JSON.stringify(logFile)}, JSON.stringify(argv));
for (const a of argv) if (a.startsWith('--print-to-pdf=')) fs.writeFileSync(a.slice('--print-to-pdf='.length), '%PDF-1.4\\n%%EOF\\n');
`);
}

function dockitWithNoBrowserInstalled(dir: string, args: readonly string[]): DockitRun {
  const preload = `${dir}/no-browser-anywhere.mjs`;
  fs.writeFileSync(preload, NO_BROWSER_ANYWHERE);
  fs.mkdirSync(`${dir}/empty-path`);
  const result = spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, DOCKIT_JS, ...args], {
    cwd: REPO,
    env: environmentOver({ PATH: `${dir}/empty-path`, DOCKIT_BROWSER: '' }),
    encoding: 'utf-8',
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

function builtPage(dir: string, name: string, source: string): string {
  fs.writeFileSync(`${dir}/${name}.md`, source);
  const built = dockit(['html', `${dir}/${name}.md`, '-o', `${dir}/${name}.html`]);
  assert.equal(built.code, 0, built.stderr);
  return readUtf8(`${dir}/${name}.html`);
}

test('flow svg and interactive checklist rendering', () => {
  const built = builtPage(temporaryDirectory(), 'rel', RUNBOOK_MD);
  for (const piece of ['class="dk-flow"', '<svg ', 'Write Markdown', 'Publish HTML &amp; PDF', 'class="dk-check-wrap"', 'class="dk-checklist"', '1 / 2 done', 'class="dk-callout dk-callout-warn"', 'dockit html release.md']) {
    assert.ok(built.includes(piece), piece);
  }
});

test('cli build neutralizes javascript url in page', () => {
  assert.ok(!builtPage(temporaryDirectory(), 'xss', '# XSS Test\n\n[Click](javascript:alert(1))\n').includes('javascript:'));
});

const STUDIO_HOOKS = ['dk-flow', 'data-checklist', 'id="btn-doctor"', 'id="btn-undo"', 'id="btn-redo"', 'id="cmd-palette"', 'id="slash-menu"', 'id="side-handle"', 'id="split-handle"', 'id="find-bar"', 'id="proj-search-in"', 'data-preview-calm', 'data-ins="tldr"', 'pick_open_file', 'sandbox="allow-scripts allow-modals"', 'id="pv-bridge"', 'referrerpolicy="no-referrer"'];

function elementsWithAStyleAttribute(html: string): string[] {
  const styled: string[] = [];
  parseHtml(html, {
    onopentag: (tag, attributes) => {
      if (attributes.has('style')) styled.push(tag);
    },
  });
  return styled;
}

function assertThePreviewIsIsolatedAndStudioIsUnstyledInline(pgHtml: string): void {
  const pvTag = /<iframe id="pv"[^>]*>/.exec(pgHtml)?.[0] ?? assert.fail('the playground has no preview frame');
  assert.ok(!pvTag.includes('allow-same-origin'), "the preview has an opaque origin, never the app's origin, storage or bridge");
  assert.deepEqual(elementsWithAStyleAttribute(readUtf8(`${REPO}/packages/cli/studio/index.html`)), [], 'Studio styles live in its stylesheet, never in a style attribute');
  assert.deepEqual(elementsWithAStyleAttribute('<p data-style="x" title="style=y">a</p><b style="color: red">b</b>'), ['b'], 'a data-style attribute or style= in a value is not a style attribute');
}

test('playground bundle substitutions and ui hooks', () => {
  const outPg = `${temporaryDirectory()}/playground.html`;
  const playground = dockit(['playground', '-o', outPg]);
  assert.equal(playground.code, 0, playground.stderr);
  const pgHtml = readUtf8(outPg);
  for (const placeholder of ['__KIT_CSS__', '__KIT_JS__', '__STUDIO_CSS__', '__STUDIO_JS__', '__STUDIO_TOKEN__']) assert.ok(!pgHtml.includes(placeholder), placeholder);
  assert.ok(pgHtml.includes('<meta name="dk-studio-token" content="">'));
  for (const hook of STUDIO_HOOKS) assert.ok(pgHtml.includes(hook), hook);
  assertThePreviewIsIsolatedAndStudioIsUnstyledInline(pgHtml);
});

const FRONTMATTER = '\ufeff---\r\n# comment line\r\ntitle: "Quoted: Title"\r\n' + "lead: 'Single quoted'\r\n" + 'url: https://example.com:8080/docs\r\n---\r\n# Body\r\n';

test('slugger and frontmatter units', () => {
  const sequence = compileMd('# Doc\n\n## 日本語 見出し\n\n## `foo` & Bar\n\n## !!!\n\n## Setup\n\n## Setup\n\n## Setup\n').bodyHtml;
  assert.deepEqual(headingIds(sequence), ['日本語-見出し', 'foo-bar', 'section', 'setup', 'setup-2', 'setup-3']);
  assert.deepEqual(headingIds(compileMd('# Doc\n\n## <code>foo</code> &amp; Bar\n').bodyHtml), ['foo-bar']);
  const { meta, body } = splitFrontmatter(FRONTMATTER);
  assert.deepEqual(meta, { title: 'Quoted: Title', lead: 'Single quoted', url: 'https://example.com:8080/docs' });
  assert.equal(body, '# Body\n');
  const unclosed = '---\ntitle: Unclosed\n# Heading\n';
  const split = splitFrontmatter(unclosed);
  assert.deepEqual([split.meta, split.body], [{}, unclosed]);
});

function assertAPageGetsItsToc(dir: string, doc: string): void {
  const withToc = dockit(['html', doc, '-o', `${dir}/toc.html`]);
  assert.equal(withToc.code, 0, withToc.stderr);
  assert.equal(withToc.stdout.trim().split(/\r\n|\r|\n/).length, 1, 'a build prints one line for the page');
  assert.ok(readUtf8(`${dir}/toc.html`).includes('class="dk-toc"'));
  assert.ok(readUtf8(`${dir}/toc.html`).includes('class="dk-shell dk-shell-toc"'));
}

function assertFrontmatterOmitsTheToc(dir: string, doc: string): void {
  const htmlNotoc = builtPage(dir, 'notoc', '---\ntoc: false\n---\n' + readUtf8(doc));
  assert.ok(!htmlNotoc.includes('class="dk-toc"'), 'frontmatter `toc: false` omits the TOC');
  assert.ok(!htmlNotoc.includes('class="dk-shell dk-shell-toc"'));
}

function assertABrokenLinkFailsButStillWrites(dir: string): void {
  fs.writeFileSync(`${dir}/broken.md`, '# Broken\n\nSee [missing](#no-such-anchor).\n');
  const failed = dockit(['html', `${dir}/broken.md`, '-o', `${dir}/b1.html`]);
  assert.equal(failed.code, 1, 'a broken internal link fails the page check');
  assert.ok(failed.stderr.includes('broken internal link #no-such-anchor'), failed.stderr);
  assert.ok(fs.statSync(`${dir}/b1.html`).isFile(), 'a page that fails the check is still written');
}

function assertTheFragmentErrors(dir: string): void {
  assertDockitFails(['html', `${dir}/nope.md`], 'file not found');
  fs.writeFileSync(`${dir}/noh1.html`, '<p>No heading</p>');
  assertDockitFails(['html', `${dir}/noh1.html`, '-o', `${dir}/noh1-out.html`], 'has no <h1>');
  fs.writeFileSync(`${dir}/styled.html`, '<h1>Styled</h1><p style="color:red">hi</p>');
  const styled = dockit(['html', `${dir}/styled.html`, '-o', `${dir}/w1.html`]);
  assert.equal(styled.code, 1);
  assert.ok(styled.stderr.includes('inline style= forbidden'), styled.stderr);
}

test('build wrap flags and error paths', () => {
  const dir = temporaryDirectory();
  const doc = `${dir}/doc.md`;
  fs.writeFileSync(doc, '# Main\n\n## Sec 1\n\nText.\n\n## Sec 2\n\nMore.\n');
  assertAPageGetsItsToc(dir, doc);
  assertFrontmatterOmitsTheToc(dir, doc);
  assertABrokenLinkFailsButStillWrites(dir);
  assertTheFragmentErrors(dir);
});

function assertAnHtmlInputPrintsItself(dir: string, env: Readonly<Record<string, string>>, logFile: string): string {
  const htmlIn = `${dir}/page.html`;
  fs.writeFileSync(htmlIn, '<!doctype html><html><body><h1>From HTML</h1></body></html>');
  const fromHtml = dockit(['pdf', htmlIn, '-o', `${dir}/from_html.pdf`], { env });
  assert.equal(fromHtml.code, 0, fromHtml.stderr);
  assert.ok(fs.readFileSync(`${dir}/from_html.pdf`).subarray(0, 8).equals(Buffer.from('%PDF-1.4')));
  assert.equal(browserArguments(readUtf8(logFile)).at(-1), pathToFileURL(fs.realpathSync(htmlIn)).href, 'an .html input goes to the browser as its own file URI');
  return htmlIn;
}

function assertMarkdownPrintsWithItsFindings(dir: string, env: Readonly<Record<string, string>>, logFile: string): void {
  fs.writeFileSync(`${dir}/doc.md`, '# From Markdown\n\nBody.\n');
  const fromMd = dockit(['pdf', `${dir}/doc.md`, '-o', `${dir}/from_md.pdf`], { env });
  assert.equal(fromMd.code, 0, fromMd.stderr);
  assert.ok(!fromMd.stdout.includes('doc-kit brief'), 'no finding, nothing extra: ' + fromMd.stdout);
  assertPlainMarkdownPrintsWithItsFindings(dir, env, logFile);
}

function assertPlainMarkdownPrintsWithItsFindings(dir: string, env: Readonly<Record<string, string>>, logFile: string): void {
  fs.copyFileSync(`${REPO}/tests/fixtures/plain_llm.md`, `${dir}/plain.md`);
  const plain = dockit(['pdf', `${dir}/plain.md`, '-o', `${dir}/plain.pdf`], { env });
  assert.equal(plain.code, 0, 'findings never fail the build');
  assert.ok(plain.stdout.startsWith(AGENT_BRIEF), plain.stdout);
  assert.match(plain.stdout, /plain\.md:1: no summary at the top/);
  assert.match(plain.stdout, /\nexported \S+plain\.pdf [^\n]+\ndockit pdf: 8 findings in \S*plain\.md \(above\); the PDF is built, but fix them in the \.md and run dockit again\n$/);
  assert.ok(browserArguments(readUtf8(logFile)).at(-1)?.endsWith('/print.html'), 'Markdown is compiled to a temporary print.html first');
}

test('pdf cli html input and error paths', () => {
  const dir = temporaryDirectory();
  const logFile = `${dir}/browser_args.json`;
  const env = { DOCKIT_BROWSER: stubBrowser(dir, logFile) };
  const htmlIn = assertAnHtmlInputPrintsItself(dir, env, logFile);
  assertMarkdownPrintsWithItsFindings(dir, env, logFile);
  assertDockitFails(['pdf', `${dir}/missing.html`], 'file not found');
  const noBrowser = dockitWithNoBrowserInstalled(dir, ['pdf', htmlIn, '-o', `${dir}/nob.pdf`]);
  assert.notEqual(noBrowser.code, 0);
  assert.ok(noBrowser.stderr.includes('no Chromium-family browser found'), noBrowser.stderr);
});

const EDGES_MD = '# Edges\n\n- outer\n  - mid\n    - leaf\n1. ordered one\n2. ordered two\n\n'
  + 'Use `<b>literal</b> *raw*` and A & B < C > D.\n\n~~~md\n:::info Not a directive\ninside tilde fence\n:::\n~~~\n';

test('list and inline escape edge cases', () => {
  const body = compileMd(EDGES_MD).bodyHtml;
  assert.ok(body.includes('<ul><li>outer<ul><li>mid<ul><li>leaf</li></ul></li></ul></li></ul>'), body);
  assert.ok(body.includes('<ol><li>ordered one</li><li>ordered two</li></ol>'), body);
  assert.ok(body.includes('<code>&lt;b&gt;literal&lt;/b&gt; *raw*</code>'), body);
  assert.ok(body.includes('A &amp; B &lt; C &gt; D.'), body);
  assert.ok(!body.includes('dk-callout'), body);
  assert.ok(body.includes(':::info Not a directive'), body);
});

function assertAWholePageAndHiddenHeadingsAreHandled(dir: string, out: string): void {
  const page = dockit(['html', out]);
  assert.notEqual(page.code, 0, 'a whole page is not a fragment: it is refused');
  assert.ok(page.stderr.includes('dockit check'), page.stderr);
  fs.writeFileSync(`${dir}/hidden.html`, '<!-- <h1>Comment</h1> --><style>h1{}</style><svg><text><h1>Drawn</h1></text></svg><h1>Real <em>A &amp; B</em> &lt;C&gt;</h1>');
  const hidden = dockit(['html', `${dir}/hidden.html`, '-o', `${dir}/hidden.page.html`]);
  assert.equal(hidden.code, 0, hidden.stderr);
  assert.ok(readUtf8(`${dir}/hidden.page.html`).includes('<title>Real A &amp; B &lt;C&gt;</title>'), 'the title is the first h1 outside comments, styles, scripts and drawings, as text');
}

function assertWithoutOutTheFragmentGetsAPageNextToIt(dir: string, body: string): void {
  const next = dockit(['html', body]);
  assert.equal(next.code, 0, next.stderr);
  assert.ok(readUtf8(`${dir}/body.page.html`).includes('<title>Wrapped Title</title>'));
  assert.equal(readUtf8(body), '<h1>Wrapped Title</h1><p>Clean body.</p>', 'without -o the page goes next to the fragment');
}

test('html wraps an html fragment', () => {
  const dir = temporaryDirectory();
  const body = `${dir}/body.html`;
  const out = `${dir}/page.html`;
  fs.writeFileSync(body, '<h1>Wrapped Title</h1><p>Clean body.</p>');
  const wrapped = dockit(['html', body, '-o', out]);
  assert.equal(wrapped.code, 0, wrapped.stderr);
  assert.ok(readUtf8(out).includes('<title>Wrapped Title</title>'));
  assertWithoutOutTheFragmentGetsAPageNextToIt(dir, body);
  assertAWholePageAndHiddenHeadingsAreHandled(dir, out);
});

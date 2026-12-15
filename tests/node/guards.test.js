import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { compileMd, unescapeHtml } from '../../packages/cli/studio/js/compiler.ts';
import { buildMarkdownFile, localImageReader } from '../../packages/cli/cli/page.ts';
import { REPO, dockit, temporaryDirectory } from './run.js';

const BUILT_CSS = `${REPO}/packages/cli/assets/kit.css`;
const read = file => fs.readFileSync(file, 'utf-8');
const write = (file, text) => fs.writeFileSync(file, text, 'utf-8');
const exists = file => fs.existsSync(file);
const isDir = file => exists(file) && fs.statSync(file).isDirectory();
const isFile = file => exists(file) && fs.statSync(file).isFile();

function sameFile(a, b) {
  const [x, y] = [fs.statSync(a), fs.statSync(b)];
  return x.dev === y.dev && x.ino === y.ino;
}

const MARKUP_TOKEN = /<!--[\s\S]*?(?:-->|$)|<[!?][^>]*>?|<\/[^>]*>?|<([a-zA-Z][^\t\n\r\f />\x00]*)(?:\s|\/(?!>))*((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
const ATTRIBUTE = /((?<=['"\s/])[^\s/>][^\s/=>]*)(\s*=+\s*('[^']*'|"[^"]*"|(?!['"])[^>\s]*))?(?:\s|\/(?!>))*/y;
const RAW_TEXT_TAGS = new Set(['script', 'style']);

function attributeValue(raw) {
  if (raw === undefined) return null;
  const quoted = /^'[\s\S]*'$|^"[\s\S]*"$/.test(raw);
  const value = quoted ? raw.slice(1, -1) : raw;
  return value ? unescapeHtml(value) : value;
}

function attributesOf(tagText, start) {
  const attrs = [];
  ATTRIBUTE.lastIndex = start;
  for (let m = ATTRIBUTE.exec(tagText); m && m[0]; m = ATTRIBUTE.exec(tagText)) attrs.push([m[1].toLowerCase(), attributeValue(m[3])]);
  return attrs;
}

function endOfRawText(html, from, tag) {
  const close = html.toLowerCase().indexOf(`</${tag}`, from);
  return close < 0 ? html.length : close;
}

function startTags(html) {
  const tags = [];
  MARKUP_TOKEN.lastIndex = 0;
  for (let m = MARKUP_TOKEN.exec(html); m; m = MARKUP_TOKEN.exec(html)) {
    if (!m[1]) continue;
    const tag = m[1].toLowerCase();
    tags.push([tag, attributesOf(m[0], m[0].length - m[2].length - 1)]);
    if (RAW_TEXT_TAGS.has(tag)) MARKUP_TOKEN.lastIndex = endOfRawText(html, MARKUP_TOKEN.lastIndex, tag);
  }
  return tags;
}

const badEvents = tags => tags.flatMap(([tag, attrs]) => attrs.filter(([k]) => k.startsWith('on')).map(([k, v]) => [tag, k, v]));
const badHrefs = tags => tags.flatMap(([tag, attrs]) => attrs.filter(([k, v]) => k === 'href' && v && v.includes('<')).map(([, v]) => [tag, v]));

function assertSafeHtml(htmlText) {
  assert.ok(!htmlText.includes('\x00'));
  assert.ok(!htmlText.includes('\\u0000'));
  const tags = startTags(htmlText);
  assert.deepEqual(badEvents(tags), [], `unexpected event handler attributes: ${JSON.stringify(badEvents(tags))}`);
  assert.deepEqual(badHrefs(tags), [], `unexpected HTML inside href: ${JSON.stringify(badHrefs(tags))}`);
}

const DATA_ISLAND = /<script id="dk-data" type="application\/json">([\s\S]*?)<\/script>/;

function compile(md, base) {
  const page = compileMd(md, '', { readLocalImage: localImageReader(base) });
  const island = page.fullHtml.match(DATA_ISLAND);
  return { body: page.bodyHtml, terms: island ? JSON.parse(island[1]).terms : {} };
}

test('mixed ordered and nested task lists preserve all items', () => {
  const base = temporaryDirectory('dockit-tasks-');
  const htmlMix = compile('- [ ] task one\n- plain item\n- [x] task two\n', base).body;
  assert.ok(htmlMix.includes('<ul data-checklist="cl-1">'), htmlMix);
  assert.ok(htmlMix.includes('data-chk="cl-1-0"'));
  assert.ok(htmlMix.includes('data-chk="cl-1-1" checked'));
  assert.ok(htmlMix.includes('<li>plain item</li>'));
  assert.ok(htmlMix.indexOf('task one') < htmlMix.indexOf('plain item'));
  assert.ok(htmlMix.indexOf('plain item') < htmlMix.indexOf('task two'), 'a mixed list keeps every item in source order');

  const htmlPure = compile('- [ ] first\n- [x] second\n', base).body;
  assert.ok(htmlPure.includes('<div class="dk-check-wrap" data-checklist="cl-1">'), 'a pure checklist keeps its progress wrapper');
  assert.ok(htmlPure.includes('<input type="checkbox" data-chk="cl-1-0">'));
  assert.ok(htmlPure.includes('<input type="checkbox" data-chk="cl-1-1" checked>'));

  const htmlNest = compile('- [ ] parent\n  - [x] child\n', base).body;
  assert.ok(htmlNest.includes('<input type="checkbox" data-chk="cl-1-0">'));
  assert.ok(htmlNest.includes('</label><ul>'), "a nested task's checkbox is outside the parent's <label>");
  assert.ok(htmlNest.includes('<li class="dk-task-li"><label class="dk-check-item"><input type="checkbox" checked><span>child</span></label></li>'));
  assert.ok(!htmlNest.includes('data-chk="cl-1-1"'), 'only top-level tasks are persisted');

  const htmlOl = compile('1. [ ] step one\n2. plain step\n3. [x] step three\n', base).body;
  assert.ok(htmlOl.includes('<ol data-checklist="cl-1">'), 'an ordered task list keeps its numbering container');
  assert.ok(htmlOl.includes('data-chk="cl-1-0"'));
  assert.ok(htmlOl.includes('data-chk="cl-1-1" checked'));
  assert.ok(htmlOl.includes('<li>plain step</li>'));
});

const INJECTION_CASES = {
  'forged NUL placeholder targeting the preceding link': '[a](u onmouseover=window.onerror=alert;throw+1 z) [b](\x00INL0\x00)',
  'out-of-range and 5000-digit forged placeholders': 'test \x00INL999\x00 and \x00INL' + '9'.repeat(5000) + '\x00',
  'NUL-free nested image inside a link URL': '[x](![a](q onmouseover=window.onerror=alert;throw+1 z))',
  'NUL-free code or kbd inside a link URL becomes #': '[docs](https://e.com/`a`/b) and [x]([[a]] onmouseover=alert(1))',
  'NUL-free inline code inside an image target does not crash lstat': 't ![alt](`a` x)',
  'glossary term colliding with the placeholder token': ':::glossary\n- INL0: token\n:::\n\nUse `code` when INL0 appears.',
  '4-level nesting restores completely': '[x [[{`c`|b}]] y](https://example.com)',
  'tip with nested kbd in label and desc': '[ [[a]] onmouseover=1]{tip="d [[k]]"}',
  'local SVG with an embedded NUL': '`code` ![svg](nul.svg)',
  'legitimate nested code in a link label': '[`code`](https://example.com)',
};

function assertNoNulInTerms(terms, label) {
  const payloadJson = JSON.stringify(terms);
  assert.ok(!payloadJson.includes('\x00'), label);
  assert.ok(!payloadJson.includes('\\u0000'), label);
}

test('compiler blocks nul and nested placeholder injection', () => {
  const base = temporaryDirectory('dockit-placeholder-');
  write(`${base}/nul.svg`, '<svg><text>\x00INL0\x00</text></svg>');
  for (const [label, md] of Object.entries(INJECTION_CASES)) {
    const { body, terms } = compile(md, base);
    assertSafeHtml(body);
    assertNoNulInTerms(terms, label);
  }

  const bodyM1 = compile(':::glossary\n- INL0: token\n:::\n\nUse `code` when INL0 appears.', base).body;
  assert.ok(bodyM1.includes('<code>code</code>'));
  assert.ok(bodyM1.includes('data-term="glossary-inl0"'));

  const bodyM2 = compile('[x [[{`c`|b}]] y](https://example.com)', base).body;
  assert.ok(bodyM2.includes('<code>c</code>'));
  assert.ok(bodyM2.includes('<ruby>'));
  assert.ok(bodyM2.includes('<kbd class="dk-kbd">'));
  assert.ok(bodyM2.includes('href="https://example.com"'));

  const m3 = compile('[ [[a]] onmouseover=1]{tip="d [[k]]"}', base);
  assert.ok(!m3.terms['tip-1'].title.includes('<kbd'));
  assert.ok(!m3.terms['tip-1'].desc.includes('<kbd'));
  assert.ok(m3.terms['tip-1'].title.includes('a onmouseover=1'));
  assert.ok(m3.terms['tip-1'].desc.includes('d k'));
  assert.ok(m3.body.includes('<kbd class="dk-kbd">a</kbd>'));

  assert.ok(compile('[docs](https://e.com/`a`/b)', base).body.includes('href="#"'));
  assert.ok(compile('t ![alt](`a` x)', base).body.includes('<img src="#" alt="alt">'));
  assert.ok(compile('[`code`](https://example.com)', base).body.includes('<a href="https://example.com"><code>code</code></a>'));
});

function assertRefusedAndKept(args, file, kept) {
  assert.notEqual(dockit(args).code, 0, args.join(' '));
  assert.equal(read(file), kept);
}

function assertCaseAliasRefused(src, orig, p) {
  const upperCaseAlias = `${p}/SAME.md`;
  const onACaseInsensitiveFileSystem = exists(upperCaseAlias) && sameFile(src, upperCaseAlias);
  if (onACaseInsensitiveFileSystem) assertRefusedAndKept(['html', src, '-o', upperCaseAlias], src, orig);
}

test('input overwrite protection across aliases symlinks hardlinks and commands', () => {
  const p = temporaryDirectory('dockit-overwrite-');
  const src = `${p}/same.md`;
  const orig = '# Keep Source\n\nBody text.\n';
  write(src, orig);

  assertRefusedAndKept(['html', src, '-o', src], src, orig);
  assertCaseAliasRefused(src, orig, p);

  const sym = `${p}/alias.html`;
  fs.symlinkSync(src, sym);
  assertRefusedAndKept(['html', src, '-o', sym], src, orig);

  const hl = `${p}/hl-out.html`;
  fs.linkSync(src, hl);
  assertRefusedAndKept(['html', src, '-o', hl], src, orig);

  const otherMd = `${p}/other.md`;
  write(otherMd, '# Other\n');
  assert.notEqual(dockit(['html', src, '-o', otherMd]).code, 0, 'HTML is never written into an existing .md path');
  assert.equal(read(otherMd), '# Other\n');
  assert.notEqual(dockit(['html', src, '-o', `${p}/new.md`]).code, 0, 'nor into a new .md path');
  assert.ok(!exists(`${p}/new.md`));

  const frag = `${p}/body.html`;
  write(frag, '<h1>Frag</h1><p>ok</p>');
  assertRefusedAndKept(['html', frag, '-o', frag], frag, '<h1>Frag</h1><p>ok</p>');

  const fakePdf = `${p}/doc.pdf`;
  fs.writeFileSync(fakePdf, Buffer.from('%PDF-1.4\n'));
  assert.notEqual(dockit(['pdf', fakePdf]).code, 0);
  assert.deepEqual(fs.readFileSync(fakePdf), Buffer.from('%PDF-1.4\n'));
});

function makeDirs(...dirs) {
  for (const dir of dirs) fs.mkdirSync(dir);
}

function assertATrailingSlashMakesADirectory(p, a) {
  const r = dockit(['html', a, '-o', `${p}/newdir/`]);
  assert.equal(r.code, 0, r.stderr);
  assert.ok(isDir(`${p}/newdir`));
  assert.ok(isFile(`${p}/newdir/a.html`), 'a trailing slash makes a new directory for the page');

  fs.mkdirSync(`${p}/clash/a.html`, { recursive: true });
  const rClash = dockit(['html', a, '-o', `${p}/clash/`]);
  assert.notEqual(rClash.code, 0);
  assert.ok(rClash.stderr.includes('existing directory'), rClash.stderr);
}

function assertBookNameCollisionsAreRefused(p, b1, b2) {
  write(`${b1}/README.md`, '# One\n');
  write(`${b2}/index.md`, '# Two\n');
  write(`${b2}/README.md`, '# Three\n');
  const bookOut = `${p}/bookout`;
  const rCol = dockit(['html', `${b1}/README.md`, `${b2}/index.md`, `${b2}/README.md`, '-o', bookOut]);
  assert.notEqual(rCol.code, 0);
  assert.ok(rCol.stderr.includes('collision'), 'README.md and index.md both become index.html');
  assert.ok(!exists(bookOut), 'no output dir/files should be created on collision');

  const nfcFile = `${b1}/${'ガイド'.normalize('NFC')}.md`;
  const nfdFile = `${b2}/${'ガイド'.normalize('NFD')}.md`;
  write(nfcFile, '# NFC\n');
  write(nfdFile, '# NFD\n');
  const rNorm = dockit(['html', nfcFile, nfdFile, '-o', `${p}/normout`]);
  assert.notEqual(rNorm.code, 0);
  assert.ok(rNorm.stderr.includes('collision'), 'NFC and NFD spellings of one name collide across directories');
  assert.ok(!exists(`${p}/normout`));
}

function assertABookFromSeveralDirectoriesNeedsAnOutputDirectory(p, b1, b2) {
  const [ch1, ch2] = [`${b1}/ch1.md`, `${b2}/ch2.md`];
  write(ch1, '# Ch1\n\nSee [Ch2](ch2.md).\n');
  write(ch2, '# Ch2\n\nBack to [Ch1](ch1.md).\n');
  const rNoO = dockit(['html', ch1, ch2]);
  assert.notEqual(rNoO.code, 0);
  assert.ok(rNoO.stderr.includes('-o DIR'), 'a book from several directories needs -o');
  assert.ok(!exists(`${b1}/ch1.html`));
  assert.ok(!exists(`${b1}/dist`));
  assert.ok(!exists(`${b2}/dist`));

  const rBook = dockit(['html', ch1, ch2, '-o', `${p}/single-book`]);
  assert.equal(rBook.code, 0, rBook.stderr);
  assert.ok(isFile(`${p}/single-book/ch1.html`));
  assert.ok(isFile(`${p}/single-book/ch2.html`));
  assert.ok(read(`${p}/single-book/ch1.html`).includes('href="ch2.html"'));
  assert.ok(read(`${p}/single-book/ch2.html`).includes('href="ch1.html"'));
}

test('trailing slash creates directory and book collisions and multi dir guard', () => {
  const p = temporaryDirectory('dockit-outdirs-');
  const a = `${p}/a.md`;
  write(a, '# Page A\n\nContent.\n');
  assertATrailingSlashMakesADirectory(p, a);
  const [b1, b2] = [`${p}/b1`, `${p}/b2`];
  makeDirs(b1, b2);
  assertBookNameCollisionsAreRefused(p, b1, b2);
  assertABookFromSeveralDirectoriesNeedsAnOutputDirectory(p, b1, b2);
});

const URI_MD = '# URI Check\n\n'
  + '[js](javascript:alert(1))\n'
  + '[JS](  JaVaScRiPt:alert(1))\n'
  + '[vb](vbscript:msgbox(1))\n'
  + '[dt](data:text/html,<script>alert(1)</script>)\n'
  + '[fl](file:///etc/passwd)\n\n'
  + '![ijs](javascript:alert`2`)\n\n'
  + 'Inline ![ivb](vbscript:msgbox) ![idt](data:text/html,<svg onload=alert`1`>) ![ifl](file:///etc/shadow)'
  + ' ![iJS]( JaVa\tScRiPt:x) and ![ok](data:image/png;base64,iVBORw0KGgo=)\n';
const DANGEROUS_SCHEMES = ['javascript:', 'vbscript:', 'data:', 'file:'];

function assertNoDangerousScheme(attr) {
  const low = attr.replace(/[\x00-\x20]+/g, '').toLowerCase();
  for (const bad of DANGEROUS_SCHEMES) assert.ok(!low.startsWith(bad), `dangerous URI scheme leaked: ${JSON.stringify(attr)}`);
}

test('links and images neutralize all dangerous uri schemes', () => {
  const src = `${temporaryDirectory('dockit-uri-')}/uri.md`;
  write(src, URI_MD);
  const out = buildMarkdownFile(src, { kitCss: read(BUILT_CSS).trim() });
  const hrefs = [...out.matchAll(/href="([^"]*)"/gi)].map(m => m[1]);
  assert.ok(hrefs.length >= 5);
  const srcs = [...out.matchAll(/<img[^>]*\bsrc="([^"]*)"/gi)].map(m => m[1]);
  assert.equal(srcs.length, 6, out);
  assert.ok(srcs.includes('data:image/png;base64,iVBORw0KGgo='), 'a data: image must survive');
  for (const attr of [...hrefs, ...srcs.filter(s => !s.startsWith('data:image/'))]) assertNoDangerousScheme(attr);
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'vitest';
import { buildMarkdownFile, localImageReader } from '../../packages/cli/cli/page.ts';
import { compileMd, unescapeHtml } from '../../packages/cli/studio/js/compiler.ts';
import { REPO, temporaryDirectory } from './run.ts';
import { type PageTerms, pageTerms, termText } from './schemas/page-data.ts';

type Attribute = readonly [name: string, value: string | null];
type StartTag = readonly [tag: string, attributes: readonly Attribute[]];

const BUILT_CSS = `${REPO}/packages/cli/assets/kit.css`;
const read = (file: string): string => fs.readFileSync(file, 'utf-8');
const write = (file: string, text: string): void => fs.writeFileSync(file, text, 'utf-8');

const MARKUP_TOKEN = /<!--[\s\S]*?(?:-->|$)|<[!?][^>]*>?|<\/[^>]*>?|<([a-zA-Z][^\t\n\r\f />\u0000]*)(?:\s|\/(?!>))*((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
const ATTRIBUTE = /((?<=['"\s/])[^\s/>][^\s/=>]*)(\s*=+\s*('[^']*'|"[^"]*"|(?!['"])[^>\s]*))?(?:\s|\/(?!>))*/y;
const RAW_TEXT_TAGS = new Set(['script', 'style']);

function attributeValue(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const quoted = /^'[\s\S]*'$|^"[\s\S]*"$/.test(raw);
  const value = quoted ? raw.slice(1, -1) : raw;
  return value ? unescapeHtml(value) : value;
}

function attributesOf(tagText: string, start: number): Attribute[] {
  const attributes: Attribute[] = [];
  ATTRIBUTE.lastIndex = start;
  for (let found = ATTRIBUTE.exec(tagText); found?.[0]; found = ATTRIBUTE.exec(tagText)) attributes.push([(found[1] ?? '').toLowerCase(), attributeValue(found[3])]);
  return attributes;
}

function endOfRawText(html: string, from: number, tag: string): number {
  const close = html.toLowerCase().indexOf(`</${tag}`, from);
  return close < 0 ? html.length : close;
}

function startTags(html: string): StartTag[] {
  const tags: StartTag[] = [];
  MARKUP_TOKEN.lastIndex = 0;
  for (let found = MARKUP_TOKEN.exec(html); found; found = MARKUP_TOKEN.exec(html)) {
    if (!found[1]) continue;
    const tag = found[1].toLowerCase();
    tags.push([tag, attributesOf(found[0], found[0].length - (found[2] ?? '').length - 1)]);
    if (RAW_TEXT_TAGS.has(tag)) MARKUP_TOKEN.lastIndex = endOfRawText(html, MARKUP_TOKEN.lastIndex, tag);
  }
  return tags;
}

const badEvents = (tags: readonly StartTag[]): unknown[] => tags.flatMap(([tag, attributes]) => attributes.filter(([name]) => name.startsWith('on')).map(([name, value]) => [tag, name, value]));
const badHrefs = (tags: readonly StartTag[]): unknown[] => tags.flatMap(([tag, attributes]) => attributes.filter(([name, value]) => name === 'href' && value?.includes('<')).map(([, value]) => [tag, value]));

function assertSafeHtml(htmlText: string): void {
  assert.ok(!htmlText.includes('\u0000'));
  assert.ok(!htmlText.includes('\\u0000'));
  const tags = startTags(htmlText);
  assert.deepEqual(badEvents(tags), [], `unexpected event handler attributes: ${JSON.stringify(badEvents(tags))}`);
  assert.deepEqual(badHrefs(tags), [], `unexpected HTML inside href: ${JSON.stringify(badHrefs(tags))}`);
}

const DATA_ISLAND = /<script id="dk-data" type="application\/json">([\s\S]*?)<\/script>/;

interface Compiled {
  readonly body: string;
  readonly terms: PageTerms;
}

function compile(markdown: string, base: string): Compiled {
  const page = compileMd(markdown, '', { readLocalImage: localImageReader(base) });
  const island = DATA_ISLAND.exec(page.fullHtml)?.[1];
  return { body: page.bodyHtml, terms: island === undefined ? {} : pageTerms(island) };
}

function assertAMixedListKeepsEveryItem(base: string): void {
  const htmlMix = compile('- [ ] task one\n- plain item\n- [x] task two\n', base).body;
  assert.ok(htmlMix.includes('<ul data-checklist="cl-1">'), htmlMix);
  assert.ok(htmlMix.includes('data-chk="cl-1-0"'));
  assert.ok(htmlMix.includes('data-chk="cl-1-1" checked'));
  assert.ok(htmlMix.includes('<li>plain item</li>'));
  assert.ok(htmlMix.indexOf('task one') < htmlMix.indexOf('plain item'));
  assert.ok(htmlMix.indexOf('plain item') < htmlMix.indexOf('task two'), 'a mixed list keeps every item in source order');
}

function assertPureNestedAndOrderedChecklists(base: string): void {
  const htmlPure = compile('- [ ] first\n- [x] second\n', base).body;
  assert.ok(htmlPure.includes('<div class="dk-check-wrap" data-checklist="cl-1">'), 'a pure checklist keeps its progress wrapper');
  assert.ok(htmlPure.includes('<input type="checkbox" data-chk="cl-1-0">'));
  assert.ok(htmlPure.includes('<input type="checkbox" data-chk="cl-1-1" checked>'));
  const htmlNest = compile('- [ ] parent\n  - [x] child\n', base).body;
  assert.ok(htmlNest.includes('<input type="checkbox" data-chk="cl-1-0">'));
  assert.ok(htmlNest.includes('</label><ul>'), "a nested task's checkbox is outside the parent's <label>");
  assert.ok(htmlNest.includes('<li class="dk-task-li"><label class="dk-check-item"><input type="checkbox" checked><span>child</span></label></li>'));
  assert.ok(!htmlNest.includes('data-chk="cl-1-1"'), 'only top-level tasks are persisted');
}

test('mixed ordered and nested task lists preserve all items', () => {
  const base = temporaryDirectory('dockit-tasks-');
  assertAMixedListKeepsEveryItem(base);
  assertPureNestedAndOrderedChecklists(base);
  const htmlOl = compile('1. [ ] step one\n2. plain step\n3. [x] step three\n', base).body;
  assert.ok(htmlOl.includes('<ol data-checklist="cl-1">'), 'an ordered task list keeps its numbering container');
  assert.ok(htmlOl.includes('data-chk="cl-1-0"'));
  assert.ok(htmlOl.includes('data-chk="cl-1-1" checked'));
  assert.ok(htmlOl.includes('<li>plain step</li>'));
});

const INJECTION_CASES: Readonly<Record<string, string>> = {
  'forged NUL placeholder targeting the preceding link': '[a](u onmouseover=window.onerror=alert;throw+1 z) [b](\u0000INL0\u0000)',
  'out-of-range and 5000-digit forged placeholders': 'test \u0000INL999\u0000 and \u0000INL' + '9'.repeat(5000) + '\u0000',
  'NUL-free nested image inside a link URL': '[x](![a](q onmouseover=window.onerror=alert;throw+1 z))',
  'NUL-free code or kbd inside a link URL becomes #': '[docs](https://e.com/`a`/b) and [x]([[a]] onmouseover=alert(1))',
  'NUL-free inline code inside an image target does not crash lstat': 't ![alt](`a` x)',
  'glossary term colliding with the placeholder token': ':::glossary\n- INL0: token\n:::\n\nUse `code` when INL0 appears.',
  '4-level nesting restores completely': '[x [[{`c`|b}]] y](https://example.com)',
  'tip with nested kbd in label and desc': '[ [[a]] onmouseover=1]{tip="d [[k]]"}',
  'local SVG with an embedded NUL': '`code` ![svg](nul.svg)',
  'legitimate nested code in a link label': '[`code`](https://example.com)',
};

function assertNoNulInTerms(terms: PageTerms, label: string): void {
  const payloadJson = JSON.stringify(terms);
  assert.ok(!payloadJson.includes('\u0000'), label);
  assert.ok(!payloadJson.includes('\\u0000'), label);
}

function assertNestedPlaceholdersRestore(base: string): void {
  const bodyM1 = compile(':::glossary\n- INL0: token\n:::\n\nUse `code` when INL0 appears.', base).body;
  assert.ok(bodyM1.includes('<code>code</code>'));
  assert.ok(bodyM1.includes('data-term="glossary-inl0"'));
  const bodyM2 = compile('[x [[{`c`|b}]] y](https://example.com)', base).body;
  assert.ok(bodyM2.includes('<code>c</code>'));
  assert.ok(bodyM2.includes('<ruby>'));
  assert.ok(bodyM2.includes('<kbd class="dk-kbd">'));
  assert.ok(bodyM2.includes('href="https://example.com"'));
}

function assertATipKeepsItsTextPlain(base: string): void {
  const tipPage = compile('[ [[a]] onmouseover=1]{tip="d [[k]]"}', base);
  assert.ok(!termText(tipPage.terms, 'tip-1', 'title').includes('<kbd'));
  assert.ok(!termText(tipPage.terms, 'tip-1', 'desc').includes('<kbd'));
  assert.ok(termText(tipPage.terms, 'tip-1', 'title').includes('a onmouseover=1'));
  assert.ok(termText(tipPage.terms, 'tip-1', 'desc').includes('d k'));
  assert.ok(tipPage.body.includes('<kbd class="dk-kbd">a</kbd>'));
}

function assertCodeInsideATargetIsDropped(base: string): void {
  assert.ok(compile('[docs](https://e.com/`a`/b)', base).body.includes('href="#"'));
  assert.ok(compile('t ![alt](`a` x)', base).body.includes('<img src="#" alt="alt">'));
  assert.ok(compile('[`code`](https://example.com)', base).body.includes('<a href="https://example.com"><code>code</code></a>'));
}

test('compiler blocks nul and nested placeholder injection', () => {
  const base = temporaryDirectory('dockit-placeholder-');
  write(`${base}/nul.svg`, '<svg><text>\u0000INL0\u0000</text></svg>');
  for (const [label, markdown] of Object.entries(INJECTION_CASES)) {
    const { body, terms } = compile(markdown, base);
    assertSafeHtml(body);
    assertNoNulInTerms(terms, label);
  }
  assertNestedPlaceholdersRestore(base);
  assertATipKeepsItsTextPlain(base);
  assertCodeInsideATargetIsDropped(base);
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

function assertNoDangerousScheme(attribute: string): void {
  const low = attribute.replace(/[\u0000- ]+/g, '').toLowerCase();
  for (const bad of DANGEROUS_SCHEMES) assert.ok(!low.startsWith(bad), `dangerous URI scheme leaked: ${JSON.stringify(attribute)}`);
}

test('links and images neutralize all dangerous uri schemes', () => {
  const src = `${temporaryDirectory('dockit-uri-')}/uri.md`;
  write(src, URI_MD);
  const out = buildMarkdownFile(src, { kitCss: read(BUILT_CSS).trim() });
  const hrefs = [...out.matchAll(/href="([^"]*)"/gi)].map(found => found[1] ?? '');
  assert.ok(hrefs.length >= 5);
  const srcs = [...out.matchAll(/<img[^>]*\bsrc="([^"]*)"/gi)].map(found => found[1] ?? '');
  assert.equal(srcs.length, 6, out);
  assert.ok(srcs.includes('data:image/png;base64,iVBORw0KGgo='), 'a data: image must survive');
  for (const attribute of [...hrefs, ...srcs.filter(image => !image.startsWith('data:image/'))]) assertNoDangerousScheme(attribute);
});

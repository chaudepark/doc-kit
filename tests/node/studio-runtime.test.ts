import assert from 'node:assert/strict';
import fs from 'node:fs';
import { expect, test } from 'vitest';
import { buildMarkdownFile } from '../../packages/cli/cli/page.ts';
import { compileMd, diagnoseMd } from '../../packages/cli/studio/js/compiler.ts';
import { eventAttributesAndHtmlInHrefs } from './python-html-parser.ts';
import { mapValues } from './record-map.ts';
import { REPO, dockit, temporaryDirectory } from './run.ts';
import { pageDataAt } from './schemas/page-data.ts';
import { shippedStudioCompiler } from './studio-dom.ts';

interface SanitizedParts {
  readonly hrefs: string[];
  readonly imageSrcs: string[];
  readonly dkData: string;
}

const KITCHEN_SINK = `${REPO}/tests/fixtures/kitchen_sink.md`;
const DANGEROUS_URI_SCHEMES = ['javascript:', 'vbscript:', 'data:', 'file:'];

const startsWithADangerousScheme = (text: string): boolean => DANGEROUS_URI_SCHEMES.some(scheme => text.startsWith(scheme));
const allMatches = (text: string, pattern: RegExp): string[] => [...text.matchAll(pattern)].map(([, found = '']) => found);

const studioCompiler = shippedStudioCompiler();

const EVERY_MAJOR_VISUAL_OR_SEMANTIC_CONSTRUCT = [
  '<section class="dk-tldr"',
  '<figure class="dk-flow"',
  '<svg ',
  '<aside class="dk-analogy"',
  'class="dk-callout dk-callout-info"',
  'class="dk-callout dk-callout-warn"',
  'class="dk-callout dk-callout-ok"',
  '<ol class="dk-steps">',
  'class="dk-check-wrap"',
  'class="dk-table-prose dk-table-code"',
  'class="dk-ba"',
  'class="dk-deep"',
  '<details>',
  '<dl class="dk-glossary">',
  '<ruby>漢字<rp>(</rp><rt>かんじ</rt><rp>)</rp></ruby>',
  '<mark class="dk-mark">ハイライト</mark>',
  '<kbd class="dk-kbd">⌘</kbd>',
];

function assertTheReadabilityCoachFindsNothing(): void {
  const readabilityCoachOnKitchenSink = dockit(['check', KITCHEN_SINK]);
  assert.equal(readabilityCoachOnKitchenSink.code, 0, readabilityCoachOnKitchenSink.stderr);
  assert.match(readabilityCoachOnKitchenSink.stdout, /^dockit check: kitchen_sink\.md — no findings in [\d.]+ms$/m);
}

test('html full rendering and gates', () => {
  const outHtml = `${temporaryDirectory()}/kitchen_sink.html`;
  const built = dockit(['html', KITCHEN_SINK, '-o', outHtml]);
  assert.equal(built.code, 0, built.stderr);
  const page = fs.readFileSync(outHtml, 'utf-8');
  for (const everyMajorVisualOrSemanticConstruct of EVERY_MAJOR_VISUAL_OR_SEMANTIC_CONSTRUCT) {
    assert.ok(page.includes(everyMajorVisualOrSemanticConstruct), `Missing expected HTML construct: ${everyMajorVisualOrSemanticConstruct}`);
  }
  assert.ok(!page.includes('javascript:'), 'XSS: javascript: URLs are neutralized');
  assert.equal(dockit(['check', outHtml]).code, 0, 'the page passes dockit check (self-contained)');
  assertTheReadabilityCoachFindsNothing();
});

function assertStudioKitchenSinkHtml(): void {
  const markdown = fs.readFileSync(KITCHEN_SINK, 'utf-8');
  const studioLiveHtml = studioCompiler.compileMd(markdown).fullHtml;
  const doctor = studioCompiler.diagnoseMd(markdown);
  for (const expected of ['class="dk-tldr"', 'class="dk-flow"', '<svg ', 'class="dk-callout dk-callout-ok"', 'class="dk-check-wrap"', 'class="dk-glossary"', '<ruby>漢字']) {
    assert.ok(studioLiveHtml.includes(expected), `Studio JS HTML missing: ${expected}`);
  }
  assert.ok(!studioLiveHtml.includes('javascript:'));
  assert.deepEqual(doctor, diagnoseMd(fs.readFileSync(KITCHEN_SINK, 'utf-8')), 'the Studio bundle and the CLI find the same');
}

function assertNoNulAndNoInjectedMarkup(name: string, field: string, text: string): void {
  assert.ok(!text.includes('\u0000'), `NUL leaked in Studio JS ${name}.${field}`);
  assert.ok(!text.includes('\\u0000'), `escaped NUL leaked in Studio JS ${name}.${field}`);
  const { badEvents, badHrefs } = eventAttributesAndHtmlInHrefs(text);
  assert.deepEqual(badEvents, [], `event attr in Studio JS ${name}.${field}: ${JSON.stringify(badEvents)}`);
  assert.deepEqual(badHrefs, [], `HTML in href in Studio JS ${name}.${field}: ${JSON.stringify(badHrefs)}`);
}

const PLACEHOLDER_FORGERY_AND_NESTING = {
  nulLink: '[a](u onmouseover=window.onerror=alert;throw+1 z) [b](\u0000I0\u0000)',
  nulOtherPrefix: '[a](u onmouseover=window.onerror=alert;throw+1 z) [b](\u0000CF0\u0000)',
  nulOob: 'oob \u0000I999\u0000 and \u0000CF999\u0000',
  nestedUrl: '[docs](https://e.com/`a`/b) and [x]([[a]] onmouseover=alert(1))',
  glossaryI: ':::glossary\n- I: current\n:::\n\nUse `code` and [l](u) when I is big.',
  nest4: '[x [[{`c`|b}]] y](https://example.com)',
  tipKbd: '[ [[a]] onmouseover=1]{tip="d [[k]]"}',
  okNested: '[`code`](https://example.com)',
};

const RENDERED_AS_EXPECTED: readonly (readonly [name: keyof typeof PLACEHOLDER_FORGERY_AND_NESTING, field: 'body' | 'full', expected: string])[] = [
  ['glossaryI', 'body', '<code>code</code>'],
  ['glossaryI', 'body', 'data-term="glossary-i"'],
  ['nest4', 'body', '<code>c</code>'],
  ['nest4', 'body', '<ruby>'],
  ['nest4', 'body', '<kbd class="dk-kbd">'],
  ['nestedUrl', 'body', 'href="#"'],
  ['okNested', 'body', '<a href="https://example.com"><code>code</code></a>'],
  ['tipKbd', 'full', '"title":" a onmouseover=1"'],
  ['tipKbd', 'full', '"desc":"d k"'],
];

function assertStudioResistsPlaceholderForgeryAndNestingIssue78(): void {
  const rendered = mapValues(PLACEHOLDER_FORGERY_AND_NESTING, markdown => {
    const compiled = studioCompiler.compileMd(markdown);
    return { body: compiled.bodyHtml, full: compiled.fullHtml };
  });
  for (const [name, out] of Object.entries(rendered)) {
    for (const field of ['body', 'full'] as const) assertNoNulAndNoInjectedMarkup(name, field, out[field]);
  }
  assert.ok(!rendered['nulOob']?.body.includes('undefined'));
  for (const [name, field, expected] of RENDERED_AS_EXPECTED) assert.ok(rendered[name]?.[field].includes(expected), `${name}.${field}: ${expected}`);
}

function assertCliAndStudioRenderPureMixedAndOrderedTaskListsAlikeIssue62(): void {
  const listCases = {
    pure: '- [ ] first\n- [x] second\n',
    mixed: '- [ ] task one\n- plain item\n- [x] task two\n',
    ordered: '1. [ ] step one\n2. plain step\n3. [x] step three\n',
  };
  const jsLists = mapValues(listCases, markdown => studioCompiler.compileMd(markdown).bodyHtml);
  expect(mapValues(jsLists, html => html.trim())).toMatchSnapshot();
  expect(mapValues(listCases, markdown => compileMd(markdown).bodyHtml.trim())).toEqual(mapValues(jsLists, html => html.trim()));
}

test('studio js runtime html parity', () => {
  assertStudioKitchenSinkHtml();
  assertStudioResistsPlaceholderForgeryAndNestingIssue78();
  assertCliAndStudioRenderPureMixedAndOrderedTaskListsAlikeIssue62();
});

const DANGEROUS_LINKS_AND_IMAGES =
  '# URI Check\n\n' +
  '[js](javascript:alert(1))\n' +
  '[JS](  JaVaScRiPt:alert(1))\n' +
  '[vb](vbscript:msgbox(1))\n' +
  '[dt](data:text/html,<script>alert(1)</script>)\n' +
  '[fl](file:///etc/passwd)\n' +
  '![ijs](javascript:alert(2))\n' +
  '![ivb](vbscript:msgbox(2))\n' +
  '![idt](data:text/html,<svg onload=alert(1)>)\n' +
  '![ifl](file:///etc/shadow)\n';

test('studio js blocks all dangerous uri schemes', () => {
  const out = studioCompiler.compileMd(DANGEROUS_LINKS_AND_IMAGES).bodyHtml;
  const attrs = allMatches(out, /(?:href|src)="([^"]*)"/gi);
  assert.ok(attrs.length >= 9, `only ${attrs.length} href/src attributes`);
  for (const attr of attrs) assert.ok(!startsWithADangerousScheme(attr.trim().toLowerCase()), `Studio JS leaked dangerous URI scheme: ${JSON.stringify(attr)}`);
});

const SHARED_SANITIZATION_MD =
  '# Parity Check\n\n' +
  ':::glossary\n' +
  '- ParityTerm: closes </script> safely, and <!-- <script> too\n' +
  ':::\n\n' +
  'Use ParityTerm and links: ' +
  '[a](javascript:alert(1)) ' +
  '[b](  JaVaScRiPt:alert(2)) ' +
  '[c](vbscript:msgbox(1)) ' +
  '[d](data:text/html,<script>1</script>) ' +
  '[e](file:///etc/passwd) ' +
  '[ok](https://example.com)\n\n' +
  'Images: ![a](javascript:alert`1`) ![b]( JaVaScRiPt:x) ![c](vbscript:x) ![d](data:text/html,hi) ' +
  '![e](file:///etc/passwd) ![ok](data:image/png;base64,iVBORw0KGgo=)\n';

const DK_DATA_ISLAND = /<script\s+id="dk-data"\s+type="application\/json">([\s\S]*?)<\/script>/;

function assertNoDangerousSource(label: string, sources: readonly string[]): void {
  for (const href of sources) {
    const low = href.replace(/[\u0000- ]+/g, '').toLowerCase();
    assert.ok(!startsWithADangerousScheme(low), `${label} leaked dangerous URI scheme: ${JSON.stringify(href)}`);
  }
}

function dataIslandOf(label: string, htmlOut: string): string {
  const island = DK_DATA_ISLAND.exec(htmlOut);
  assert.ok(island, `${label} missing dk-data island`);
  const rawIsland = island[1] ?? '';
  assert.ok(!rawIsland.includes('<'), `${label} left a raw '<' in the dk-data island (#64)`);
  assert.ok(JSON.stringify(pageDataAt(rawIsland, [])).includes('closes </script> safely, and <!-- <script> too'), `${label} lost glossary text`);
  return rawIsland;
}

function sanitizedPageParts(label: string, htmlOut: string): SanitizedParts {
  const hrefs = allMatches(htmlOut, /<a[^>]*\bhref="([^"]*)"/gi);
  assert.ok(hrefs.includes('https://example.com'), `${label} dropped legitimate link`);
  const imageSrcs = allMatches(htmlOut, /<img[^>]*\bsrc="([^"]*)"/gi);
  assert.equal(imageSrcs.length, 6, `${label} lost an image`);
  assertNoDangerousSource(label, [...hrefs, ...imageSrcs.slice(0, -1)]);
  return { hrefs, imageSrcs, dkData: dataIslandOf(label, htmlOut) };
}

test('studio js and the cli share one sanitization', () => {
  const source = `${temporaryDirectory()}/parity.md`;
  fs.writeFileSync(source, SHARED_SANITIZATION_MD);
  const kitCss = fs.readFileSync(`${REPO}/packages/cli/assets/kit.css`, 'utf-8').trim();
  const cliHtml = buildMarkdownFile(source, { kitCss });
  const jsHtml = studioCompiler.compileMd(SHARED_SANITIZATION_MD).fullHtml;
  const cli = sanitizedPageParts('cli', cliHtml);
  const studio = sanitizedPageParts('studio_js', jsHtml);
  expect(cli).toMatchSnapshot();
  assert.deepEqual(cli.imageSrcs, studio.imageSrcs, 'both compilers neutralize the same image sources');
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { compileMd } from '../../packages/cli/studio/js/compiler.ts';
import { KITCHEN_SINK, NESTING_LIMITS_OF_THE_PYTHON_COMPILER, SPEC_DIR, corpusMarkdownIn, range, readCorpus, scratchDir } from './compiler-spec-support.ts';
import { dockit } from './run.ts';

type Warning = ReturnType<typeof compileMd>['warnings'][number];

const { MAX_NESTING_DEPTH, NESTING_TOO_DEEP_WARNING } = NESTING_LIMITS_OF_THE_PYTHON_COMPILER;
const warningLineOf = (warning: Warning): number => warning.line;

const BLOCK_TREE_DOCUMENT = '# Title\n\nSome *text*\non two lines\n\n> quoted\n> - item\n\n- [x] done\n  - nested\n\n    indented under it\n'
  + '3. three\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```py\ncode\n```\n\n---\n\n:::info Title\nbody\n:::\n\n'
  + ':::glossary\n- API: interface\n:::\n\n:::flow\nA -> B\n:::\n\n:::cardz\n### not a card\n:::\n\n:::details\n:::\n';
const STARTS_A_TOP_LEVEL_BLOCK = /\n(?=<(?:h1|p|blockquote|div|ol|hr|dl|figure|h3|details)\b)/;
const TOP_LEVEL_BLOCK_OPENERS = [
  '<h1>', '<p>', '<blockquote>', '<div class="dk-check-wrap"', '<ol start="3">', '<div class="dk-table-wrap">', '<div class="dk-code">', '<hr>',
  '<div class="dk-callout dk-callout-info"', '<dl class="dk-glossary">', '<figure class="dk-flow"', '<h3 id="not-a-card">', '<details>',
];

function assertTheBlocksAreReadIntoOneTree(blocks: readonly string[], bodyHtml: string): void {
  assert.equal(blocks.length, TOP_LEVEL_BLOCK_OPENERS.length, bodyHtml);
  assert.deepEqual(blocks.map((block, index) => block.startsWith(TOP_LEVEL_BLOCK_OPENERS[index] ?? '')), TOP_LEVEL_BLOCK_OPENERS.map(() => true), bodyHtml);
  assert.equal(blocks[1], '<p>Some <em>text</em> on two lines</p>');
  assert.equal(blocks[2], '<blockquote><p>quoted</p>\n<ul><li>item</li></ul></blockquote>');
  assert.ok(blocks[3]?.includes('<input type="checkbox" data-chk="cl-1-0" checked><span>done</span></label><ul><li>nested<p>indented under it</p></li></ul></li>'), blocks[3]);
  assert.ok(blocks[9]?.includes('<dt>API</dt><dd>interface</dd>'), blocks[9]);
  assert.equal(blocks[12], '<details><summary>Details</summary><div class="dk-details-body"></div></details>');
}

test('the block parser reads the document into one tree issue 52', () => {
  const page = compileMd(BLOCK_TREE_DOCUMENT);
  expect({ body: page.bodyHtml, warnings: page.warnings }).toMatchSnapshot();
  assertTheBlocksAreReadIntoOneTree(page.bodyHtml.split(STARTS_A_TOP_LEVEL_BLOCK), page.bodyHtml);
  assert.deepEqual(page.warnings.map(warningLineOf), [BLOCK_TREE_DOCUMENT.split('\n').indexOf(':::cardz') + 1]);
});

test('warnings come in the order of the document though the tree is built first issue 52', () => {
  const tooDeep = '> '.repeat(MAX_NESTING_DEPTH + 1) + 'deep';
  const source = `![a](/etc/hosts)\n\n:::never-heard-of\n${tooDeep}\n:::\n\n![b](notes.txt)\n\n:::\nstray\n\n:::info\nopen`;
  const { warnings } = compileMd(source);
  const inDocumentOrder = [
    'image "/etc/hosts" not embedded',
    'unknown directive :::never-heard-of:',
    NESTING_TOO_DEEP_WARNING,
    'image "notes.txt" not embedded',
    "a ':::' line closes no directive",
    ':::info is never closed',
  ];
  assert.equal(warnings.length, inDocumentOrder.length, JSON.stringify(warnings));
  assert.deepEqual(warnings.map((warning, index) => warning.message.slice(0, inDocumentOrder[index]?.length)), inDocumentOrder);
  assert.deepEqual(warnings.map(warningLineOf), [1, 3, 4, 7, 9, 12]);
});

const EVERY_KIND_OF_WARNING_SOURCE = '---\ntitle: T\ntoc: maybe\n---\n# Head ![h](/abs.png)\n\nFirst line of a paragraph\n'
  + 'and an image ![p](../up.png) on its second line\n:::\n\n![block](notes.txt)\n\n'
  + '| a | b |\n| -- | -- |\n| x | ![t](/t.png) |\n\n- item\n  - nested ![l](C:/x.png)\n\n'
  + ':::nope\n> quoted ![q](~/q.png)\n:::\n\n:::info ![c](/c.png)\nbody\n';
const REFUSED = '; its alt text is shown instead';
const ABSOLUTE = 'absolute paths are not read' + REFUSED;
const EVERY_KIND_OF_WARNING: readonly (readonly [number, string])[] = [
  [3, 'frontmatter toc: "maybe" is not auto, true or false'],
  [5, 'image "/abs.png" not embedded: ' + ABSOLUTE],
  [7, `image "../up.png" not embedded: '..' leaves the document's folder` + REFUSED],
  [9, "a ':::' line closes no directive: it is shown as text"],
  [11, 'image "notes.txt" not embedded: only .png, .jpg, .jpeg, .gif, .webp, .avif, .svg files are embedded' + REFUSED],
  [15, 'image "/t.png" not embedded: ' + ABSOLUTE],
  [18, 'image "C:/x.png" not embedded: ' + ABSOLUTE],
  [20, 'unknown directive :::nope: its title is dropped and its body is shown as plain blocks'],
  [21, 'image "~/q.png" not embedded: ' + ABSOLUTE],
  [24, ':::info is never closed: it runs to the end of the document'],
  [24, 'image "/c.png" not embedded: ' + ABSOLUTE],
];
const IMAGE = '![x](/x.png)';
const LAYOUTS_WITH_IMAGES = `:::cards\nintro ${IMAGE}\n### One ${IMAGE}\nbody ${IMAGE}\n### Two\n\n- ${IMAGE}\n:::\n\n`
  + `:::picker Pick ${IMAGE}\nintro\n### A ${IMAGE}\ntext ${IMAGE}\n### B\n${IMAGE}\n:::\n\n`
  + `:::steps\nbefore ${IMAGE}\n1. one ${IMAGE}\n2. two\n\n   indented ${IMAGE}\nbetween ${IMAGE}\n- x\n:::\n\n`
  + `:::ba Old | New\nold ${IMAGE}\n---\nnew ${IMAGE}\n:::\n\n`
  + `:::glossary\n- Term: means ${IMAGE}\n:::\n\n:::lead\nlead\n${IMAGE}\n:::\n\n:::flow ${IMAGE}\na -> b\n:::\n\n`
  + `> quote\n>\n> ${IMAGE}\n> :::\n\n- [ ] task ${IMAGE}\n  more\n\n  \`\`\`\n  ![x](/not-an-image-in-code.png)\n  \`\`\`\n`;

function corpusWarningInputs(): Record<string, string> {
  const documents = [...corpusMarkdownIn('docs'), ...corpusMarkdownIn('showcase'), 'src/sample.md', KITCHEN_SINK].sort();
  const specCases = corpusMarkdownIn(SPEC_DIR).sort();
  return {
    ...Object.fromEntries(documents.map(rel => [rel, readCorpus(rel)])),
    ...Object.fromEntries(specCases.map(rel => [`spec/${path.basename(rel)}`, readCorpus(rel)])),
  };
}

function warningLineInputs(): Record<string, string> {
  const cap = MAX_NESTING_DEPTH;
  return {
    'every-kind': EVERY_KIND_OF_WARNING_SOURCE,
    'quoted-value-with-invisible-characters': '---\ntoc: "it\'s"\n---\n![x](/it\'s.png) ![x](/a"b\'.png) ![x](/n\u00a0b.png) ![x](/z\u200b.png)\n'
      + '![x](/t&#9;ab.png) ![x](/back\\slash.png) ![x](/\u{1f600}.png) ![x](/x\u{e0001}.png) ![x](/bell&#x7;.png)\n',
    'crlf-and-bom': '\ufeff---\r\ndepth: deep\r\n---\r\n\r\n' + IMAGE + '\r\n',
    'nesting-in-a-directive': 'intro\n\n:::info\n' + '> '.repeat(cap + 3) + 'deep\n:::\n\n' + '> '.repeat(cap + 1) + 'deeper\n',
    'nesting-in-a-list': '- a\n' + range(1, cap + 4).map(level => '  '.repeat(level) + '- item ' + IMAGE).join('\n'),
    layouts: LAYOUTS_WITH_IMAGES,
    ...corpusWarningInputs(),
  };
}

function assertTheCliPrintsEveryWarningWithItsLine(): void {
  const dir = scratchDir();
  fs.writeFileSync(`${dir}/doc.md`, EVERY_KIND_OF_WARNING_SOURCE);
  const cli = dockit(['html', `${dir}/doc.md`, '-o', `${dir}/doc.html`]);
  assert.equal(cli.code, 0, cli.stderr);
  const printed = cli.stderr.split(/\r\n|\r|\n/).filter(line => line.startsWith('dockit: warning: '));
  assert.deepEqual(printed, EVERY_KIND_OF_WARNING.map(([line, message]) => `dockit: warning: doc.md:${line}: ${message}`));
}

function assertTheLayoutWarningsComeInLineOrder(layouts: readonly Warning[], source: string): void {
  const layoutLines = layouts.map(warningLineOf);
  assert.deepEqual(layoutLines, [...layoutLines].sort((earlier, later) => earlier - later), 'warnings come in the order of their lines');
  const codeLine = source.split('\n').indexOf('  ![x](/not-an-image-in-code.png)') + 1;
  assert.ok(!layoutLines.includes(codeLine), 'an image in a code block is no image');
}

test('every warning names its source line alike in both compilers and the cli prints it issue 128', () => {
  const inputs = warningLineInputs();
  const studio = Object.fromEntries(Object.entries(inputs).map(([name, markdown]) => [name, { html: compileMd(markdown).warnings }] as const));
  expect(studio).toMatchSnapshot();
  const warningsOf = (name: string): Warning[] => studio[name]?.html ?? [];
  assert.deepEqual(warningsOf('every-kind'), EVERY_KIND_OF_WARNING.map(([line, message]) => ({ line, message })));
  assert.deepEqual(warningsOf('crlf-and-bom').map(warningLineOf), [2, 5]);
  assert.deepEqual(warningsOf('nesting-in-a-directive'), [{ line: 4, message: NESTING_TOO_DEEP_WARNING }]);
  assert.deepEqual(warningsOf('nesting-in-a-list').at(-1), { line: MAX_NESTING_DEPTH + 1, message: NESTING_TOO_DEEP_WARNING });
  assertTheLayoutWarningsComeInLineOrder(warningsOf('layouts'), inputs['layouts'] ?? '');
  assertTheCliPrintsEveryWarningWithItsLine();
});

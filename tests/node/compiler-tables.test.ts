import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'vitest';
import { localImageReader } from '../../packages/cli/cli/page.ts';
import { compileMd } from '../../packages/cli/studio/js/compiler.ts';
import { SRC_SAMPLE, readUtf8 } from './compiler-pages.ts';
import { REPO } from './run.ts';

const countMatches = (text: string, pattern: RegExp): number => (text.match(pattern) ?? []).length;

function rowsWithMoreCellsThanTheHeader(name: string, body: string): string[] {
  const split: string[] = [];
  for (const table of body.match(/<table\b[\s\S]*?<\/table>/g) ?? []) {
    const parts = table.split('</thead>');
    const header = countMatches(parts[0] ?? '', /<th\b/g);
    const rows = parts.at(-1)?.match(/<tr>[\s\S]*?<\/tr>/g) ?? [];
    split.push(...rows.filter(row => countMatches(row, /<t[hd]\b/g) > header).map(row => `${name}: ${[...row].slice(0, 120).join('')}`));
  }
  return split;
}

const markdownIn = (dir: string): string[] => fs.readdirSync(`${REPO}/${dir}`).filter(name => name.endsWith('.md')).map(name => `${REPO}/${dir}/${name}`);

const COMMAND_COLUMN_TABLE = `| Task | When to run it | Command |
| --- | --- | --- |
| Everything CI checks | Before every push; the pre-push hook runs it for you | \`make ci\` |
| The Node tests | After a compiler change, to compare the output with the goldens | \`make test-node\` |
| Rewrite the goldens | Only when a compiler change explains every difference in the output | \`DOCKIT_UPDATE_GOLDEN=1 make test-node\` |
| Drift | After editing src/kit.css | \`make check-drift\` |
`;

test('a column of inline code gets the width of its longest unbreakable token issue 142', () => {
  const body = compileMd(COMMAND_COLUMN_TABLE, 'commands.md').bodyHtml;
  assert.ok(
    body.startsWith('<div class="dk-table-wrap"><table class="dk-table-prose dk-table-code"><colgroup><col class="dk-col-sm"><col class="dk-col-fill"><col class="dk-col-lg"></colgroup>'),
    `DOCKIT_UPDATE_GOLDEN= needs the large column, where the prose share alone gave it the small one: ${body.slice(0, 220)}`,
  );
  assert.ok(body.includes('<code>DOCKIT_UPDATE_GOLDEN=<wbr>1 make test-<wbr>node</code>'), body);
  assert.ok(body.includes('<code>make check-<wbr>drift</code>'), body);
});

test('a code column is never narrowed below its longest token to fit the fill issue 142', () => {
  const markdown = '| Name | Meaning | Default | Example |\n| --- | --- | --- | --- |\n| out | Where the page is written, next to the source unless a folder is given here | the folder of the Markdown source file | `dockit html guide.md --out=build/reviewer_guide.html` |\n';
  const body = compileMd(markdown, 'narrow.md').bodyHtml;
  assert.ok(body.startsWith('<div class="dk-table-wrap"><table class="dk-table-prose dk-table-code"><colgroup><col class="dk-col-xs"><col class="dk-col-fill"><col class="dk-col-sm"><col class="dk-col-lg"></colgroup>'), body.slice(0, 220));
});

test('code in a wide script breaks between its characters and claims no wide column issue 142', () => {
  const markdown = '| 記法 | 説明 |\n| --- | --- |\n| `{漢字\\|ふりがな}` | 漢字の上にふりがなを振り、読みにくい語を読み手に助けるための記法です |\n';
  const body = compileMd(markdown, 'ruby.md').bodyHtml;
  assert.ok(body.startsWith('<div class="dk-table-wrap"><table class="dk-table-prose dk-table-code"><colgroup><col class="dk-col-sm"><col class="dk-col-fill"></colgroup>'), body.slice(0, 220));
});

test('inline code in a table breaks only after slashes hyphens and equals signs inside a token issue 142', () => {
  const markdown = '| Flag | Example |\n| --- | --- |\n| `--out=dist/site` | `/usr/bin/env -i a-b x==y` |\n\nOutside: `make check-drift`\n';
  const body = compileMd(markdown, 'flags.md').bodyHtml;
  assert.ok(body.includes('<td><code>/usr/<wbr>bin/<wbr>env -i a-<wbr>b x==<wbr>y</code></td>'), body);
  assert.ok(body.includes('<th><code>--out=<wbr>dist/<wbr>site</code></th>'), body);
  assert.ok(body.includes('<p>Outside: <code>make check-drift</code></p>'), 'inline code outside tables is untouched');
});

test('no table row in the repository docs splits into more cells than its header', () => {
  const docs = [...markdownIn('docs'), ...markdownIn('apps/web/showcase'), SRC_SAMPLE, `${REPO}/README.md`, `${REPO}/README.ja.md`];
  const split: string[] = [];
  for (const doc of docs) {
    const name = doc.split('/').pop() ?? doc;
    const body = compileMd(readUtf8(doc), name, { readLocalImage: localImageReader(doc.slice(0, doc.lastIndexOf('/'))) }).bodyHtml;
    split.push(...rowsWithMoreCellsThanTheHeader(name, body));
  }
  assert.ok(docs.length > 5, docs.join(', '));
  assert.deepEqual(split, [], 'a | inside a cell, even in backticks, splits the row: write it as \\|');
});

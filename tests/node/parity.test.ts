import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'vitest';
import { CORPUS, type Outcome, REPO, copy, corpusMarkdown, inPool, recordedOutcome, trackedFiles, write } from './harness.ts';

type Setup = (cwd: string) => void;
type DocAndPage = readonly [string, string];

const MARKDOWN = corpusMarkdown();
const SPEC_FRAGMENTS = trackedFiles('tests/spec/*.html');

const placeFile = (name: string, text: string): Setup => cwd => write(`${cwd}/${name}`, text);
const placeCopy = (from: string, name: string): Setup => cwd => copy(from, `${cwd}/${name}`);
const ONE_DOC = placeFile('a.md', '# A\n');

const pageOf = (found: Outcome): string => fs.readFileSync(`${found.cwd}/page.html`, 'utf-8');
const htmlOf = (doc: string): Promise<Outcome> => recordedOutcome(`html ${doc}`, { argv: ['html', `${CORPUS}/${doc}`, '-o', 'page.html'] });
const checkPageOf = ([doc, page]: DocAndPage): Promise<Outcome> => recordedOutcome(`check the page of ${doc}`, { argv: ['check', 'page.html'], setup: placeFile('page.html', page) });
const checkOf = (root: string) => (doc: string): Promise<Outcome> => recordedOutcome(`check ${doc}`, { argv: ['check', `${root}/${doc}`] });
const pdfOf = (doc: string): Promise<Outcome> => recordedOutcome(`pdf ${doc}`, { argv: ['pdf', `${CORPUS}/${doc}`, '-o', 'out.pdf'] });
const wrapOf = (fragment: string): Promise<Outcome> => recordedOutcome(`html ${fragment}`, { argv: ['html', 'frag.html'], setup: placeCopy(fragment, 'frag.html') });
const sameWith = (setup: Setup) => (argv: readonly string[]): Promise<Outcome> => recordedOutcome(JSON.stringify(argv), { argv, setup });

function placeBookFolder(cwd: string): void {
  fs.mkdirSync(`${cwd}/book`);
  fs.copyFileSync(`${CORPUS}/README.md`, `${cwd}/book/README.md`);
  fs.copyFileSync(`${CORPUS}/docs/syntax.md`, `${cwd}/book/syntax.md`);
  fs.copyFileSync(`${CORPUS}/docs/syntax.en.md`, `${cwd}/book/syntax.en.md`);
  write(`${cwd}/book/.hidden.md`, '# hidden\n');
}

function placeTwoLinkedDocs(cwd: string): void {
  write(`${cwd}/guide.md`, '# Guide\n\nSee [the other](other.md#part) and [missing](gone.md).\n');
  write(`${cwd}/other.md`, '# Other\n\n## Part\n\nText.\n');
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const IMAGES_PAGE = [
  '# Images', '', '![dot](img/dot.png)', '', '![outside](../secret.png)', '', '![link](link.png)', '',
  '![svg](img/pic.svg "Caption")', '', '![text](note.txt)', '', '![big](big.png)', '', '![dir](img)', '', '![gone](nope.png)', '',
  '![abs](/etc/hosts)', '', '![web](https://example.com/a.png)', '',
].join('\n');

function placeImages(cwd: string): void {
  fs.mkdirSync(`${cwd}/doc/img`, { recursive: true });
  fs.writeFileSync(`${cwd}/doc/img/dot.png`, PNG);
  fs.writeFileSync(`${cwd}/secret.png`, PNG);
  fs.symlinkSync('../secret.png', `${cwd}/doc/link.png`);
  write(`${cwd}/doc/img/pic.svg`, '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><title>t</title></svg>');
  write(`${cwd}/doc/note.txt`, 'not an image');
  fs.writeFileSync(`${cwd}/doc/big.png`, Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]));
  write(`${cwd}/doc/page.md`, IMAGES_PAGE);
}

function placeBadlyEncodedInputs(cwd: string): void {
  fs.writeFileSync(`${cwd}/latin1.md`, Buffer.from([0x23, 0x20, 0x43, 0x61, 0x66, 0xe9, 0x0a]));
  fs.writeFileSync(`${cwd}/cut.md`, Buffer.from([0x23, 0x20, 0xe3, 0x81]));
  fs.writeFileSync(`${cwd}/bom.md`, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('# Bom\n\nText.\n')]));
  write(`${cwd}/crlf.md`, '# Crlf\r\n\r\nOne\rTwo\r\n');
}

function placeTroublesomeInputs(cwd: string): void {
  write(`${cwd}/a.md`, '# A\n\nText.\n');
  write(`${cwd}/b.md`, '# B\n\nText.\n');
  fs.mkdirSync(`${cwd}/empty`);
  write(`${cwd}/empty/c.md`, '# C\n');
  placeBadlyEncodedInputs(cwd);
  write(`${cwd}/whole.html`, '<!DOCTYPE html><html><body><h1>x</h1></body></html>');
  write(`${cwd}/noh1.html`, '<p>no heading</p>');
  write(`${cwd}/bad.html`, '<!doctype html><html><head><script src="https://example.com/x.js"></script></head><body></body></html>');
  write(`${cwd}/file.txt`, 'x');
}

const ERROR_CASES: readonly (readonly string[])[] = [
  ['html', 'missing.md'], ['check', 'missing.md'], ['pdf', 'missing.md'], ['check', 'missing.html'],
  ['html', 'empty'], ['html', 'latin1.md'], ['check', 'latin1.md'], ['pdf', 'latin1.md'], ['check', 'empty'],
  ['html', 'a.md', '-o', 'a.md'], ['html', 'a.md', '-o', 'b.md'], ['html', 'a.md', '-o', 'empty'], ['html', 'a.md', 'b.md', '-o', 'a.md'],
  ['html', 'a.md', 'empty/../a.md', '-o', 'out'], ['html', 'a.md', 'empty/c.md'], ['html', 'whole.html'], ['html', 'noh1.html'],
  ['pdf', 'a.md', '-o', 'a.md'], ['pdf', 'a.md', '-o', 'empty'], ['html', 'a.md', '-o', 'file.txt/'], ['check', 'bad.html'],
  ['html', 'bom.md', '-o', 'bom.html'], ['html', 'crlf.md', '-o', 'crlf.html'], ['check', 'cut.md'],
];

const USAGE_CASES: readonly (readonly string[])[] = [
  [], ['confluence'], ['confluence', 'x.md'], ['bogus'], ['htm'], ['--help'], ['-h'], ['-V'], ['--version'], ['-Vx'], ['-hx'],
  ['--'], ['--', 'html'], ['--', 'htm'], ['--bogus'], ['--bogus', 'html'], ['-x'], ['--he'], ['--ver'], ['--=x'],
  ['--help=1'], ['-h', 'html'], ['html', '-h'], ['html', '--help'], ['html', '-o'], ['html', '--out'], ['html', '-x'], ['html', '--bogus'],
  ['html', 'a.md', '-o', 'x', 'b.md'], ['html', '-oo'], ['html', '-1'], ['html', '--ou=x', 'a.md'], ['html', '--o', 'x', 'a.md'],
  ['pdf', 'a.md', 'b.md'], ['check', '-o', 'x'], ['new', 'a', 'b'], ['studio', 'a', 'b'], ['preview', 'a', 'b'], ['bench', 'a', 'b'],
  ['playground', 'x'], ['minify', 'a', 'b'], ['minify', '--help'], ['playground', '--help'], ['bench', '-h'],
  ['new', '--help'], ['pdf', '--help'], ['check', '--help'], ['studio', '--help'], ['preview', '--help'],
  ['html'], ['pdf'], ['check'], ['preview'], ['html', '--', '-o'], ['html', '-o', '--', 'x'], ['html', '-ho'], ['html', '-oh'],
  ['x.md'], ['dir/x'], ['a\\b'], ['notes.markdown'], ['page.HTM'], ['-'], ['html', '-'], ['html', '-o=x', 'a.md'], ['html', '-o', '-x'],
  ['html', '-o', '-1', 'a.md'], ['html', '--out', '--', 'a.md'], ['a b'], ['--', 'a b'], ['--h'], ['-hV'], ['-Vh'],
];

const ARGUMENT_TOKENS = ['html', 'check', 'new', '-o', 'x', '--out=y', '-h', '--', '-V', '-x', 'a.md', '-oz', '--ou', '-'];

function tokenAt(seed: number): string {
  const token = ARGUMENT_TOKENS[seed % ARGUMENT_TOKENS.length];
  if (token === undefined) throw new RangeError(`no argument token at ${seed}`);
  return token;
}

function generatedArgumentLists(count: number): string[][] {
  let seed = 132;
  const lists: string[][] = [];
  for (let i = 0; i < count; i++) {
    const list: string[] = [];
    for (let j = 0; j <= i % 4; j++) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      list.push(tokenAt(seed));
    }
    lists.push(list);
  }
  return [...new Map(lists.map(list => [JSON.stringify(list), list])).values()];
}

const GENERATED_ARGUMENTS = generatedArgumentLists(160);

const docAndPage = async (doc: string): Promise<DocAndPage> => [doc, pageOf(await htmlOf(doc))];
const isPage = ([, page]: DocAndPage): boolean => page.startsWith('<!doctype html>');

async function htmlThenCheck(): Promise<void> {
  const pages = await inPool(MARKDOWN, docAndPage);
  assert.equal(pages.filter(isPage).length, MARKDOWN.length);
  await inPool(pages, checkPageOf);
}

test(`html, then check on the page, for each of the ${MARKDOWN.length} Markdown files of the corpus`, htmlThenCheck);

test(`check (Doctor) for each of the ${MARKDOWN.length} Markdown files of the corpus`, () => inPool(MARKDOWN, checkOf(CORPUS)));

test(`pdf prints the same page with the same browser arguments for each of the ${MARKDOWN.length} Markdown files`, () => inPool(MARKDOWN, pdfOf));

test(`html wraps and check verifies each of the ${SPEC_FRAGMENTS.length} spec fragments`, async () => {
  await inPool(SPEC_FRAGMENTS, wrapOf);
  await inPool(SPEC_FRAGMENTS, checkOf(REPO));
});

test('a folder becomes a book, and a list of files becomes a book in -o DIR', async () => {
  await recordedOutcome('html docs/', { argv: ['html', `${CORPUS}/docs`, '-o', 'book'] });
  await recordedOutcome('html showcase', { argv: ['html', `${CORPUS}/showcase/index.md`, `${CORPUS}/showcase/git-rebase.md`, `${CORPUS}/showcase/ipod-classic.md`, '-o', 'site/'] });
  await recordedOutcome('html folder next to sources', { argv: ['html', 'book'], setup: placeBookFolder });
});

test('default outputs, plain dockit <file>, new, and Markdown links built away from their folder', async () => {
  await recordedOutcome('dockit guide.md', { argv: ['guide.md'], setup: placeTwoLinkedDocs });
  await recordedOutcome('html -o elsewhere', { argv: ['html', 'guide.md', '-o', 'out/'], setup: placeTwoLinkedDocs });
  await recordedOutcome('html two files', { argv: ['html', 'guide.md', 'other.md'], setup: placeTwoLinkedDocs });
  await recordedOutcome('new', { argv: ['new'] });
  await recordedOutcome('new twice', { argv: ['new', 'notes'], setup: placeFile('notes.md', 'mine\n') });
  await recordedOutcome('new ja', { argv: ['new', 'sub/dir/ja.markdown'], env: { LANG: 'ja_JP.UTF-8' } });
  await recordedOutcome('pdf of a page', { argv: ['pdf', 'page.html'], setup: placeCopy('tests/spec/01-headings-and-paragraphs.html', 'page.html') });
});

test('images: embedded when inside the folder, refused with a warning otherwise', () => recordedOutcome('images', { argv: ['html', 'doc/page.md', '-o', 'page.html'], setup: placeImages }));

test(`error paths: missing files, bad input, unusable outputs (${ERROR_CASES.length} cases)`, () => inPool(ERROR_CASES, sameWith(placeTroublesomeInputs)));

test(`usage errors, help and version, the removed confluence command and unknown commands (${USAGE_CASES.length} cases)`, () => inPool(USAGE_CASES, sameWith(ONE_DOC)));

test(`generated argument lists parse, fail and run the same (${GENERATED_ARGUMENTS.length} distinct of 160 generated)`, () => inPool(GENERATED_ARGUMENTS, sameWith(ONE_DOC)));

test('maintainer commands: playground and minify', async () => {
  await recordedOutcome('playground', { argv: ['playground', '-o', 'play.html'] });
  await recordedOutcome('minify', { argv: ['minify', `${REPO}/packages/cli/src/kit.css`, '-o', 'kit.css'] });
  await recordedOutcome('minify missing', { argv: ['minify', 'none.css', '-o', 'out.css'] });
  await recordedOutcome('minify low contrast', { argv: ['minify', 'low.css', '-o', 'out/'], setup: placeFile('low.css', ':root{--fg:#777;--bg:#888}\nbody{color:#777;background:#888}\n') });
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { CORPUS, REPO, copy, corpusMarkdown, goldenOutcomes, inPool, trackedFiles, write } from './harness.js';

const MARKDOWN = corpusMarkdown();
const SPEC_FRAGMENTS = trackedFiles('tests/spec/*.html');

const placeFile = (name, text) => cwd => write(`${cwd}/${name}`, text);
const placeCopy = (from, name) => cwd => copy(from, `${cwd}/${name}`);
const ONE_DOC = placeFile('a.md', '# A\n');

const pageOf = found => fs.readFileSync(`${found.cwd}/page.html`, 'utf-8');
const htmlOf = golden => doc => golden.same(`html ${doc}`, { argv: ['html', `${CORPUS}/${doc}`, '-o', 'page.html'] });
const checkPageOf = golden => ([doc, page]) => golden.same(`check the page of ${doc}`, { argv: ['check', 'page.html'], setup: placeFile('page.html', page) });
const checkOf = (golden, root) => doc => golden.same(`check ${doc}`, { argv: ['check', `${root}/${doc}`] });
const pdfOf = golden => doc => golden.same(`pdf ${doc}`, { argv: ['pdf', `${CORPUS}/${doc}`, '-o', 'out.pdf'] });
const wrapOf = golden => frag => golden.same(`html ${frag}`, { argv: ['html', 'frag.html'], setup: placeCopy(frag, 'frag.html') });
const sameWith = (golden, setup) => argv => golden.same(JSON.stringify(argv), { argv, setup });

function placeBookFolder(cwd) {
  fs.mkdirSync(`${cwd}/book`);
  fs.copyFileSync(`${CORPUS}/README.md`, `${cwd}/book/README.md`);
  fs.copyFileSync(`${CORPUS}/docs/syntax.md`, `${cwd}/book/syntax.md`);
  fs.copyFileSync(`${CORPUS}/docs/syntax.en.md`, `${cwd}/book/syntax.en.md`);
  write(`${cwd}/book/.hidden.md`, '# hidden\n');
}

function placeTwoLinkedDocs(cwd) {
  write(`${cwd}/guide.md`, '# Guide\n\nSee [the other](other.md#part) and [missing](gone.md).\n');
  write(`${cwd}/other.md`, '# Other\n\n## Part\n\nText.\n');
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const IMAGES_PAGE = [
  '# Images', '', '![dot](img/dot.png)', '', '![outside](../secret.png)', '', '![link](link.png)', '',
  '![svg](img/pic.svg "Caption")', '', '![text](note.txt)', '', '![big](big.png)', '', '![dir](img)', '', '![gone](nope.png)', '',
  '![abs](/etc/hosts)', '', '![web](https://example.com/a.png)', '',
].join('\n');

function placeImages(cwd) {
  fs.mkdirSync(`${cwd}/doc/img`, { recursive: true });
  fs.writeFileSync(`${cwd}/doc/img/dot.png`, PNG);
  fs.writeFileSync(`${cwd}/secret.png`, PNG);
  fs.symlinkSync('../secret.png', `${cwd}/doc/link.png`);
  write(`${cwd}/doc/img/pic.svg`, '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><title>t</title></svg>');
  write(`${cwd}/doc/note.txt`, 'not an image');
  fs.writeFileSync(`${cwd}/doc/big.png`, Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]));
  write(`${cwd}/doc/page.md`, IMAGES_PAGE);
}

function placeTroublesomeInputs(cwd) {
  write(`${cwd}/a.md`, '# A\n\nText.\n');
  if (!fs.existsSync(`${cwd}/A.md`)) write(`${cwd}/A.md`, '# A\n\nText.\n');
  write(`${cwd}/b.md`, '# B\n\nText.\n');
  fs.mkdirSync(`${cwd}/empty`);
  write(`${cwd}/empty/c.md`, '# C\n');
  fs.writeFileSync(`${cwd}/latin1.md`, Buffer.from([0x23, 0x20, 0x43, 0x61, 0x66, 0xe9, 0x0a]));
  fs.writeFileSync(`${cwd}/cut.md`, Buffer.from([0x23, 0x20, 0xe3, 0x81]));
  fs.writeFileSync(`${cwd}/bom.md`, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('# Bom\n\nText.\n')]));
  write(`${cwd}/crlf.md`, '# Crlf\r\n\r\nOne\rTwo\r\n');
  write(`${cwd}/whole.html`, '<!DOCTYPE html><html><body><h1>x</h1></body></html>');
  write(`${cwd}/noh1.html`, '<p>no heading</p>');
  write(`${cwd}/bad.html`, '<!doctype html><html><head><script src="https://example.com/x.js"></script></head><body></body></html>');
  write(`${cwd}/file.txt`, 'x');
}

const ERROR_CASES = [
  ['html', 'missing.md'], ['check', 'missing.md'], ['pdf', 'missing.md'], ['check', 'missing.html'],
  ['html', 'empty'], ['html', 'latin1.md'], ['check', 'latin1.md'], ['pdf', 'latin1.md'], ['check', 'empty'],
  ['html', 'a.md', '-o', 'a.md'], ['html', 'a.md', '-o', 'b.md'], ['html', 'a.md', '-o', 'empty'], ['html', 'a.md', 'b.md', '-o', 'a.md'],
  ['html', 'a.md', 'A.md', '-o', 'out'], ['html', 'a.md', 'empty/c.md'], ['html', 'whole.html'], ['html', 'noh1.html'],
  ['pdf', 'a.md', '-o', 'a.md'], ['pdf', 'a.md', '-o', 'empty'], ['html', 'a.md', '-o', 'file.txt/'], ['check', 'bad.html'],
  ['html', 'bom.md', '-o', 'bom.html'], ['html', 'crlf.md', '-o', 'crlf.html'], ['check', 'cut.md'],
];

const USAGE_CASES = [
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

function generatedArgumentLists(count) {
  let seed = 132;
  const lists = [];
  for (let i = 0; i < count; i++) {
    const list = [];
    for (let k = 0; k <= i % 4; k++) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      list.push(ARGUMENT_TOKENS[seed % ARGUMENT_TOKENS.length]);
    }
    lists.push(list);
  }
  return lists;
}

async function withGolden(group, work) {
  const golden = goldenOutcomes(group);
  await work(golden);
  golden.finish();
}

const docAndPage = golden => async doc => [doc, pageOf(await htmlOf(golden)(doc))];
const isPage = ([, page]) => page.startsWith('<!doctype html>');

async function htmlThenCheck(golden) {
  const pages = await inPool(MARKDOWN, docAndPage(golden));
  assert.equal(pages.filter(isPage).length, MARKDOWN.length);
  await inPool(pages, checkPageOf(golden));
}

test(`html, then check on the page, for each of the ${MARKDOWN.length} Markdown files of the corpus`, () => withGolden('html-then-check', htmlThenCheck));

test(`check (Doctor) for each of the ${MARKDOWN.length} Markdown files of the corpus`, () => withGolden('check-markdown', golden => inPool(MARKDOWN, checkOf(golden, CORPUS))));

test(`pdf prints the same page with the same browser arguments for each of the ${MARKDOWN.length} Markdown files`, () => withGolden('pdf', golden => inPool(MARKDOWN, pdfOf(golden))));

test(`html wraps and check verifies each of the ${SPEC_FRAGMENTS.length} spec fragments`, () => withGolden('spec-fragments', async golden => {
  await inPool(SPEC_FRAGMENTS, wrapOf(golden));
  await inPool(SPEC_FRAGMENTS, checkOf(golden, REPO));
}));

test('a folder becomes a book, and a list of files becomes a book in -o DIR', () => withGolden('books', async golden => {
  await golden.same('html docs/', { argv: ['html', `${CORPUS}/docs`, '-o', 'book'] });
  await golden.same('html showcase', { argv: ['html', `${CORPUS}/showcase/index.md`, `${CORPUS}/showcase/git-rebase.md`, `${CORPUS}/showcase/ipod-classic.md`, '-o', 'site/'] });
  await golden.same('html folder next to sources', { argv: ['html', 'book'], setup: placeBookFolder });
}));

test('default outputs, plain dockit <file>, new, and Markdown links built away from their folder', () => withGolden('defaults-and-new', async golden => {
  await golden.same('dockit guide.md', { argv: ['guide.md'], setup: placeTwoLinkedDocs });
  await golden.same('html -o elsewhere', { argv: ['html', 'guide.md', '-o', 'out/'], setup: placeTwoLinkedDocs });
  await golden.same('html two files', { argv: ['html', 'guide.md', 'other.md'], setup: placeTwoLinkedDocs });
  await golden.same('new', { argv: ['new'] });
  await golden.same('new twice', { argv: ['new', 'notes'], setup: placeFile('notes.md', 'mine\n') });
  await golden.same('new ja', { argv: ['new', 'sub/dir/ja.markdown'], env: { LANG: 'ja_JP.UTF-8' } });
  await golden.same('pdf of a page', { argv: ['pdf', 'page.html'], setup: placeCopy('tests/spec/01-headings-and-paragraphs.html', 'page.html') });
}));

test('images: embedded when inside the folder, refused with a warning otherwise', () => withGolden('images', golden => golden.same('images', { argv: ['html', 'doc/page.md', '-o', 'page.html'], setup: placeImages })));

test(`error paths: missing files, bad input, unusable outputs (${ERROR_CASES.length} cases)`, () => withGolden('errors', golden => inPool(ERROR_CASES, sameWith(golden, placeTroublesomeInputs))));

test(`usage errors, help and version, the removed confluence command and unknown commands (${USAGE_CASES.length} cases)`, () => withGolden('usage', golden => inPool(USAGE_CASES, sameWith(golden, ONE_DOC))));

test('generated argument lists parse, fail and run the same (160 cases)', () => withGolden('generated-arguments', golden => inPool(generatedArgumentLists(160), sameWith(golden, ONE_DOC))));

test('maintainer commands: playground and minify', () => withGolden('maintainer', async golden => {
  await golden.same('playground', { argv: ['playground', '-o', 'play.html'] });
  await golden.same('minify', { argv: ['minify', `${REPO}/src/kit.css`, '-o', 'kit.css'] });
  await golden.same('minify missing', { argv: ['minify', 'none.css', '-o', 'out.css'] });
  await golden.same('minify low contrast', { argv: ['minify', 'low.css', '-o', 'out/'], setup: placeFile('low.css', ':root{--fg:#777;--bg:#888}\nbody{color:#777;background:#888}\n') });
}));

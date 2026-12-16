import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'vitest';
import { dockit, temporaryDirectory } from './run.ts';

const read = (file: string): string => fs.readFileSync(file, 'utf-8');
const write = (file: string, text: string): void => fs.writeFileSync(file, text, 'utf-8');
const exists = (file: string): boolean => fs.existsSync(file);
const isDir = (file: string): boolean => exists(file) && fs.statSync(file).isDirectory();
const isFile = (file: string): boolean => exists(file) && fs.statSync(file).isFile();

function sameFile(first: string, second: string): boolean {
  const [one, other] = [fs.statSync(first), fs.statSync(second)];
  return one.dev === other.dev && one.ino === other.ino;
}

function assertRefusedAndKept(args: readonly string[], file: string, kept: string): void {
  assert.notEqual(dockit(args).code, 0, args.join(' '));
  assert.equal(read(file), kept);
}

function assertCaseAliasRefused(src: string, orig: string, dir: string): void {
  const upperCaseAlias = `${dir}/SAME.md`;
  const onACaseInsensitiveFileSystem = exists(upperCaseAlias) && sameFile(src, upperCaseAlias);
  if (onACaseInsensitiveFileSystem) assertRefusedAndKept(['html', src, '-o', upperCaseAlias], src, orig);
}

function assertLinksToTheSourceAreRefused(dir: string, src: string, orig: string): void {
  assertRefusedAndKept(['html', src, '-o', src], src, orig);
  assertCaseAliasRefused(src, orig, dir);
  const sym = `${dir}/alias.html`;
  fs.symlinkSync(src, sym);
  assertRefusedAndKept(['html', src, '-o', sym], src, orig);
  const hardLink = `${dir}/hl-out.html`;
  fs.linkSync(src, hardLink);
  assertRefusedAndKept(['html', src, '-o', hardLink], src, orig);
}

function assertNoHtmlIsWrittenOverMarkdown(dir: string, src: string): void {
  const otherMd = `${dir}/other.md`;
  write(otherMd, '# Other\n');
  assert.notEqual(dockit(['html', src, '-o', otherMd]).code, 0, 'HTML is never written into an existing .md path');
  assert.equal(read(otherMd), '# Other\n');
  assert.notEqual(dockit(['html', src, '-o', `${dir}/new.md`]).code, 0, 'nor into a new .md path');
  assert.ok(!exists(`${dir}/new.md`));
}

function assertOtherInputsAreKept(dir: string): void {
  const frag = `${dir}/body.html`;
  write(frag, '<h1>Frag</h1><p>ok</p>');
  assertRefusedAndKept(['html', frag, '-o', frag], frag, '<h1>Frag</h1><p>ok</p>');
  const fakePdf = `${dir}/doc.pdf`;
  fs.writeFileSync(fakePdf, Buffer.from('%PDF-1.4\n'));
  assert.notEqual(dockit(['pdf', fakePdf]).code, 0);
  assert.deepEqual(fs.readFileSync(fakePdf), Buffer.from('%PDF-1.4\n'));
}

test('input overwrite protection across aliases symlinks hardlinks and commands', () => {
  const dir = temporaryDirectory('dockit-overwrite-');
  const src = `${dir}/same.md`;
  const orig = '# Keep Source\n\nBody text.\n';
  write(src, orig);
  assertLinksToTheSourceAreRefused(dir, src, orig);
  assertNoHtmlIsWrittenOverMarkdown(dir, src);
  assertOtherInputsAreKept(dir);
});

function makeDirs(...dirs: string[]): void {
  for (const dir of dirs) fs.mkdirSync(dir);
}

function assertATrailingSlashMakesADirectory(dir: string, page: string): void {
  const made = dockit(['html', page, '-o', `${dir}/newdir/`]);
  assert.equal(made.code, 0, made.stderr);
  assert.ok(isDir(`${dir}/newdir`));
  assert.ok(isFile(`${dir}/newdir/a.html`), 'a trailing slash makes a new directory for the page');
  fs.mkdirSync(`${dir}/clash/a.html`, { recursive: true });
  const clash = dockit(['html', page, '-o', `${dir}/clash/`]);
  assert.notEqual(clash.code, 0);
  assert.ok(clash.stderr.includes('existing directory'), clash.stderr);
}

function assertTheIndexNamesCollide(dir: string, first: string, second: string): void {
  write(`${first}/README.md`, '# One\n');
  write(`${second}/index.md`, '# Two\n');
  write(`${second}/README.md`, '# Three\n');
  const bookOut = `${dir}/bookout`;
  const collided = dockit(['html', `${first}/README.md`, `${second}/index.md`, `${second}/README.md`, '-o', bookOut]);
  assert.notEqual(collided.code, 0);
  assert.ok(collided.stderr.includes('collision'), 'README.md and index.md both become index.html');
  assert.ok(!exists(bookOut), 'no output dir/files should be created on collision');
}

function assertBookNameCollisionsAreRefused(dir: string, first: string, second: string): void {
  assertTheIndexNamesCollide(dir, first, second);
  const nfcFile = `${first}/${'ガイド'.normalize('NFC')}.md`;
  const nfdFile = `${second}/${'ガイド'.normalize('NFD')}.md`;
  write(nfcFile, '# NFC\n');
  write(nfdFile, '# NFD\n');
  const normalized = dockit(['html', nfcFile, nfdFile, '-o', `${dir}/normout`]);
  assert.notEqual(normalized.code, 0);
  assert.ok(normalized.stderr.includes('collision'), 'NFC and NFD spellings of one name collide across directories');
  assert.ok(!exists(`${dir}/normout`));
}

function assertTheBookWithoutAnOutputIsRefused(first: string, second: string, chapters: readonly string[]): void {
  const withoutOutput = dockit(['html', ...chapters]);
  assert.notEqual(withoutOutput.code, 0);
  assert.ok(withoutOutput.stderr.includes('-o DIR'), 'a book from several directories needs -o');
  assert.ok(!exists(`${first}/ch1.html`));
  assert.ok(!exists(`${first}/dist`));
  assert.ok(!exists(`${second}/dist`));
}

function assertABookFromSeveralDirectoriesNeedsAnOutputDirectory(dir: string, first: string, second: string): void {
  const [ch1, ch2] = [`${first}/ch1.md`, `${second}/ch2.md`];
  write(ch1, '# Ch1\n\nSee [Ch2](ch2.md).\n');
  write(ch2, '# Ch2\n\nBack to [Ch1](ch1.md).\n');
  assertTheBookWithoutAnOutputIsRefused(first, second, [ch1, ch2]);
  const book = dockit(['html', ch1, ch2, '-o', `${dir}/single-book`]);
  assert.equal(book.code, 0, book.stderr);
  assert.ok(isFile(`${dir}/single-book/ch1.html`));
  assert.ok(isFile(`${dir}/single-book/ch2.html`));
  assert.ok(read(`${dir}/single-book/ch1.html`).includes('href="ch2.html"'));
  assert.ok(read(`${dir}/single-book/ch2.html`).includes('href="ch1.html"'));
}

test('trailing slash creates directory and book collisions and multi dir guard', () => {
  const dir = temporaryDirectory('dockit-outdirs-');
  const page = `${dir}/a.md`;
  write(page, '# Page A\n\nContent.\n');
  assertATrailingSlashMakesADirectory(dir, page);
  const [first, second] = [`${dir}/b1`, `${dir}/b2`];
  makeDirs(first, second);
  assertBookNameCollisionsAreRefused(dir, first, second);
  assertABookFromSeveralDirectoriesNeedsAnOutputDirectory(dir, first, second);
});

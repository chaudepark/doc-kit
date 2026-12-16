import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { shortUsage } from '../../packages/cli/cli/main.ts';
import { getVersion } from '../../packages/cli/cli/version.ts';
import { MAINTAINER_COMMANDS, lineCount, runWithoutTerminal, write } from './cli-runs.ts';
import { temporaryDirectory } from './run.ts';

const CONFLUENCE_CASES = [['confluence'], ['confluence', 'guide.md'], ['confluence', 'guide.md', '-o', 'guide.xml'], ['confluence', 'page.html'], ['confluence', '--help']];

function assertTheRemovedCommandSaysSo(args: readonly string[], dir: string): void {
  const removed = `dockit: Confluence support was removed in doc-kit ${getVersion()}; doc-kit writes HTML (dockit html) and PDF (dockit pdf)\n`;
  const run = runWithoutTerminal(args, { cwd: dir });
  assert.equal(run.code, 2, run.stderr);
  assert.equal(run.stdout, '');
  assert.equal(run.stderr, removed);
}

describe('the removed confluence command says so in one line and writes nothing', () => {
  const dir = temporaryDirectory();
  write(`${dir}/guide.md`, '# Guide\n');
  write(`${dir}/page.html`, '<h1>Page</h1>');
  for (const args of CONFLUENCE_CASES) test(args.join(' '), () => assertTheRemovedCommandSaysSo(args, dir));
  afterAll(() => assert.deepEqual(fs.readdirSync(dir).sort(), ['guide.md', 'page.html'], 'nothing is written'));
});

function assertTheBareCommandPrintsTheShortUsage(dir: string): void {
  const bare = runWithoutTerminal([], { cwd: dir });
  assert.equal(bare.code, 2);
  assert.equal(bare.stdout, '');
  assert.equal(bare.stderr.trim(), shortUsage().trim());
}

function assertTheCommandNeedsAnArgument(command: string, dir: string): void {
  const run = runWithoutTerminal([command], { cwd: dir });
  assert.equal(run.code, 2, run.stderr);
  assert.equal(run.stderr.trim().split('\n').length, 1, run.stderr);
  assert.ok(run.stderr.startsWith(`dockit ${command}:`), run.stderr);
}

function assertAnUnknownCommandNamesNoMaintainerCommand(dir: string): void {
  const unknown = runWithoutTerminal(['frobnicate'], { cwd: dir });
  assert.equal(unknown.code, 2);
  assert.ok(unknown.stderr.includes('frobnicate'));
  for (const name of MAINTAINER_COMMANDS) assert.ok(!unknown.stderr.includes(name), name);
}

describe('without a terminal dockit never prompts', () => {
  const dir = temporaryDirectory();
  beforeAll(() => assertTheBareCommandPrintsTheShortUsage(dir));
  for (const command of ['html', 'pdf', 'check', 'preview']) test(command, () => assertTheCommandNeedsAnArgument(command, dir));
  afterAll(() => assertAnUnknownCommandNamesNoMaintainerCommand(dir));
});

function assertAFolderBecomesABook(dir: string): void {
  fs.mkdirSync(`${dir}/book`);
  write(`${dir}/book/README.md`, '# Book\n\n[One](one.md)\n');
  write(`${dir}/book/one.md`, '# One\n\nText.\n');
  const run = runWithoutTerminal(['html', 'book'], { cwd: dir });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(lineCount(run.stdout), 2, run.stdout);
  assert.ok(fs.readFileSync(`${dir}/book/index.html`, 'utf-8').includes('href="one.html"'), 'a folder becomes a book, each page next to its source');
  assert.ok(fs.readFileSync(`${dir}/book/one.html`, 'utf-8').includes('dk-book'));
}

function assertAMissingPathIsNotFound(dir: string): void {
  const missing = runWithoutTerminal(['nope.md'], { cwd: dir });
  assert.equal(missing.code, 1);
  assert.ok(missing.stderr.includes('file not found'), missing.stderr);
}

test('a bare path makes html next to it', () => {
  const dir = temporaryDirectory();
  write(`${dir}/guide.md`, '# Guide\n\n## One\n\nA.\n\n## Two\n\nB.\n');
  const run = runWithoutTerminal(['guide.md'], { cwd: dir });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(lineCount(run.stdout), 1, run.stdout);
  assert.ok(fs.readFileSync(`${dir}/guide.html`, 'utf-8').includes('class="dk-toc"'));
  assert.ok(!fs.existsSync(`${dir}/dist`), 'the page goes next to its source, not into dist/');
  assertAFolderBecomesABook(dir);
  assertAMissingPathIsNotFound(dir);
});

function assertASecondNewDocumentLeavesTheFirst(dir: string, first: string): void {
  const run = runWithoutTerminal(['new'], { cwd: dir, env: { LC_ALL: 'en_US.UTF-8', LANG: 'ja_JP.UTF-8' } });
  assert.equal(run.code, 0, run.stderr);
  assert.ok(run.stdout.includes('doc-2.md'), run.stdout);
  assert.ok(fs.readFileSync(`${dir}/doc-2.md`, 'utf-8').includes('Key takeaways'));
  assert.equal(fs.readFileSync(`${dir}/doc.md`, 'utf-8'), first);
}

test('new never overwrites and follows the locale', () => {
  const dir = temporaryDirectory();
  const japanese = runWithoutTerminal(['new'], { cwd: dir, env: { LANG: 'ja_JP.UTF-8' } });
  assert.equal(japanese.code, 0, japanese.stderr);
  const first = fs.readFileSync(`${dir}/doc.md`, 'utf-8');
  assert.ok(first.includes('このページでわかること'));
  assertASecondNewDocumentLeavesTheFirst(dir, first);
  const named = runWithoutTerminal(['new', 'guide'], { cwd: dir });
  assert.equal(named.code, 0, named.stderr);
  assert.ok(fs.statSync(`${dir}/guide.md`).isFile(), 'a name without an extension becomes a .md file');
  assert.equal(runWithoutTerminal(['html', 'guide.md'], { cwd: dir }).code, 0);
});

test('dockit html prints nothing extra when there is no finding issue 134', () => {
  const dir = temporaryDirectory();
  write(`${dir}/note.md`, '# Note\n\nShort and clear.\n');
  const run = runWithoutTerminal(['html', 'note.md'], { cwd: dir });
  assert.equal(run.code, 0, run.stderr);
  assert.match(run.stdout, /^built \S+note\.html \([\d.]+ KB\) in [\d.]+ms\n$/);
});

function assertTheBadPageFailsTheCheck(dir: string): void {
  write(`${dir}/bad.html`, '<!doctype html><html><body><p style="color:red">x</p></body></html>');
  const bad = runWithoutTerminal(['check', 'bad.html'], { cwd: dir });
  assert.equal(bad.code, 1);
  assert.ok(bad.stderr.includes('bad.html'), bad.stderr);
}

test('check reads markdown as readability and html as the page check', () => {
  const dir = temporaryDirectory();
  write(`${dir}/guide.md`, '# Guide\n\nShort and clear.\n');
  assert.equal(runWithoutTerminal(['html', 'guide.md'], { cwd: dir }).code, 0);
  const checked = runWithoutTerminal(['check', 'guide.md', 'guide.html'], { cwd: dir });
  assert.equal(checked.code, 0, checked.stderr);
  assert.ok(checked.stdout.includes('dockit check: guide.md — no findings in '), checked.stdout);
  assert.ok(checked.stdout.includes('ok (1 page'), checked.stdout);
  assertTheBadPageFailsTheCheck(dir);
});

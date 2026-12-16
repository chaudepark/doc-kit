import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { beforeAll, describe, test } from 'vitest';
import { DOCKIT_JS, NO_BROWSER, REPO, temporaryDirectory } from './run.ts';
import { environmentWith } from './schemas/repository-environment.ts';
import { type Openers, type TerminalSession, fakeOpeners, spawnInATerminal } from './terminal-session.ts';

const LOCALE_VARIABLES = ['LC_ALL', 'LC_MESSAGES', 'LANG'];
const write = (file: string, text: string): void => fs.writeFileSync(file, text, 'utf-8');

const DISPATCH_AT_A_TERMINAL = `
Object.defineProperty(process.stdin, 'isTTY', { value: true });
Object.defineProperty(process.stdout, 'isTTY', { value: true });
const { dispatch } = await import(process.argv[1]);
process.exitCode = await dispatch(JSON.parse(process.argv[2]));
`;

function dispatchAtATerminal(argv: readonly string[], lang: string): string {
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', DISPATCH_AT_A_TERMINAL, `${REPO}/packages/cli/cli/main.ts`, JSON.stringify(argv)], {
    cwd: REPO,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf-8',
    env: environmentWith({ DOCKIT_BROWSER: NO_BROWSER, LC_ALL: lang }, ['CI']),
  });
  assert.equal(child.status, 0, child.stderr);
  return child.stdout;
}

test('at a terminal dockit html lists the findings without the agent brief issue 134', () => {
  const folder = temporaryDirectory();
  fs.copyFileSync(`${REPO}/tests/fixtures/plain_llm.md`, `${folder}/report.md`);
  const printed = dispatchAtATerminal(['html', `${folder}/report.md`], 'en_US.UTF-8');
  assert.match(printed.replace(/\u001b\[\d+m/g, ''), /^report\.md — \d+ things to fix\n  No summary at the top \(line 1\): /m);
  assert.ok(!printed.includes('doc-kit brief'), printed);
});

function runWithoutTerminal(args: readonly string[], cwd: string): string {
  return spawnSync(process.execPath, [DOCKIT_JS, ...args], {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf-8',
    env: environmentWith({ DOCKIT_BROWSER: NO_BROWSER }, LOCALE_VARIABLES),
  }).stdout;
}

describe('results speak the menu language at a terminal and stay plain for scripts', () => {
  const folder = temporaryDirectory();
  beforeAll(() => {
    write(`${folder}/guide.md`, '# Guide\n\nHello.\n');
    assert.match(runWithoutTerminal(['html', 'guide.md'], folder), /^built \S*guide\.html \([0-9.]+ KB\) in [0-9.]+ms\n$/, 'scripts may parse this line');
  });
  const commands: ReadonlyArray<readonly [readonly string[], string]> = [[['html', `${folder}/guide.md`], 'guide.html'], [['new', `${folder}/n.md`], 'n']];
  for (const [lang, done] of [['ja_JP.UTF-8', 'できました: '], ['en_US.UTF-8', 'Done: ']] as const) {
    for (const [argv, name] of commands) {
      test(`${lang} ${argv[0] ?? ''}`, () => {
        const printed = dispatchAtATerminal(argv, lang);
        assert.ok(printed.startsWith(done + name), printed);
        assert.ok(!printed.includes(folder), 'a person sees the file name, not the full path');
      });
    }
  }
});

async function makeHtmlOfTheFirstDocument(term: TerminalSession): Promise<void> {
  await term.expect('HTML にする');
  term.type('2\n');
  await term.expect('1) guide.md');
  term.type('1\n');
  await term.expect('できました: guide.html（');
}

async function declineToOpenAndQuit(term: TerminalSession): Promise<void> {
  await term.expect('[Y/n]');
  term.type('n\n');
  term.forget();
  await term.expect('0) ');
  term.type('0\n');
  assert.equal(await term.exitCode(), 0, term.text());
}

async function makeHtmlFromTheMenuInATerminal(folder: string, openers: Openers): Promise<void> {
  const term = spawnInATerminal([], folder, openers);
  try {
    await makeHtmlOfTheFirstDocument(term);
    await declineToOpenAndQuit(term);
  } finally {
    await term.end();
  }
}

const JS_STACK_FRAME = /\n\s+at .+:\d+:\d+\)?\r?\n/;

async function assertACommandWithoutItsFileAsksWithThePickerAndCtrlCEndsWith130AndNoTraceback(folder: string, openers: Openers): Promise<void> {
  const term = spawnInATerminal(['pdf'], folder, openers);
  try {
    await term.expect(') guide.md');
    term.type('\u0003');
    assert.equal(await term.exitCode(), 130, term.text());
    assert.ok(!term.text().includes('Traceback'), term.text());
    assert.doesNotMatch(term.text(), JS_STACK_FRAME);
  } finally {
    await term.end();
  }
}

test.skipIf(process.platform === 'win32' && 'pseudo-terminals are POSIX only')('dockit in a real terminal makes html from the menu', async () => {
  const folder = temporaryDirectory();
  write(`${folder}/guide.md`, '# Guide\n\nHello.\n');
  const openers = fakeOpeners();
  await makeHtmlFromTheMenuInATerminal(folder, openers);
  assert.ok(fs.readFileSync(`${folder}/guide.html`, 'utf-8').includes('<title>Guide</title>'));
  await assertACommandWithoutItsFileAsksWithThePickerAndCtrlCEndsWith130AndNoTraceback(folder, openers);
  assert.ok(!fs.existsSync(openers.marker), 'answering n opens nothing');
});

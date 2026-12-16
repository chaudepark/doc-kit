import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { beforeAll, describe, test } from 'vitest';
import { parserUsage } from '../../packages/cli/cli/help.ts';
import { uiLang } from '../../packages/cli/cli/interactive.js';
import { i18nText } from '../../packages/cli/studio/js/i18n.ts';
import { DOCKIT_JS, NO_BROWSER, REPO, temporaryDirectory } from './run.js';

const LOCALE_VARIABLES = ['LC_ALL', 'LC_MESSAGES', 'LANG'];
const withoutKeys = (env, keys) => Object.fromEntries(Object.entries(env).filter(([key]) => !keys.includes(key)));
const write = (file, text) => fs.writeFileSync(file, text, 'utf-8');
const isFile = file => fs.existsSync(file) && fs.statSync(file).isFile();

const MENU_CHILD = `
import fs from 'node:fs';
import { runMenu } from ${JSON.stringify(`${REPO}/packages/cli/cli/interactive.js`)};
import { dispatch } from ${JSON.stringify(`${REPO}/packages/cli/cli/main.js`)};
import { htmlOutputFor } from ${JSON.stringify(`${REPO}/packages/cli/cli/html.js`)};
const [typed, lang, cwd, resultFile] = process.argv.slice(1);
const lines = typed.split(/(?<=\\n)/);
const shown = [], opened = [];
const input = { readLine: async () => lines.shift() ?? '' };
const output = { isTTY: false, write: text => shown.push(text) };
const rc = await runMenu({ input, output, run: dispatch, cwd, lang, openFile: p => opened.push(p), htmlOutputFor });
fs.writeFileSync(resultFile, JSON.stringify({ rc, shown: shown.join(''), opened }));
`;

function menu(td, typed, lang = 'ja') {
  const scratch = temporaryDirectory('dockit-menu-');
  const printedFile = `${scratch}/printed.txt`;
  const resultFile = `${scratch}/result.json`;
  const printed = fs.openSync(printedFile, 'w');
  try {
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', MENU_CHILD, typed, lang, td, resultFile], {
      cwd: scratch,
      stdio: ['ignore', printed, printed],
      env: { ...process.env, DOCKIT_BROWSER: NO_BROWSER },
    });
    assert.equal(child.status, 0, fs.readFileSync(printedFile, 'utf-8'));
  } finally {
    fs.closeSync(printed);
  }
  const { rc, shown, opened } = JSON.parse(fs.readFileSync(resultFile, 'utf-8'));
  return { rc, shown, printed: fs.readFileSync(printedFile, 'utf-8'), opened };
}

test('menu makes html of the newest file and offers to open it', () => {
  const p = temporaryDirectory();
  write(`${p}/old.md`, '# Old\n');
  fs.utimesSync(`${p}/old.md`, 1, 1);
  write(`${p}/new.md`, '# New\n');
  let { rc, shown, opened } = menu(p, '2\n1\n\n0\n');
  assert.equal(rc, 0);
  for (const item of ['Studio を開く', 'HTML にする', 'PDF にする', '新しい文書を作る', '文章をチェックする']) assert.ok(shown.includes(item), item);
  assert.ok(shown.indexOf('1) new.md') < shown.indexOf('2) old.md'), 'newest first');
  assert.ok(isFile(`${p}/new.html`));
  assert.ok(!fs.existsSync(`${p}/old.html`));
  assert.deepEqual(opened, [`${p}/new.html`], 'Enter means yes: open the page');
  ({ rc, shown, opened } = menu(p, '2\n2\nn\nq\n', 'en'));
  assert.ok(shown.includes('Make HTML'));
  assert.ok(isFile(`${p}/old.html`));
  assert.deepEqual(opened, []);
});

test('bad input is asked again and end of input quits', () => {
  const p = temporaryDirectory();
  write(`${p}/a.md`, '# A\n');
  const { rc, shown } = menu(p, '9\nabc\n2\n7\nzzz.md\nnotes.txt\n\n\n');
  assert.equal(rc, 0);
  assert.ok(shown.split('もう一度').length - 1 >= 2, shown);
  assert.ok(!fs.existsSync(`${p}/a.html`));
  const exitCodesAfterCtrlD = ['', '2\n', '2\np\n', '4\n'].map(typed => menu(p, typed).rc);
  assert.deepEqual(exitCodesAfterCtrlD, [0, 0, 0, 0], 'Ctrl-D anywhere quits cleanly');
  const fullWidthDigitsFromAJapaneseIme = '２\n１\nn\n0\n';
  assert.equal(menu(p, fullWidthDigitsFromAJapaneseIme).rc, 0);
  assert.ok(isFile(`${p}/a.html`));
});

test('picker takes a typed or dragged path and shows at most twenty', () => {
  const p = temporaryDirectory();
  for (let i = 0; i < 25; i++) write(`${p}/f${String(i).padStart(2, '0')}.md`, `# F${i}\n`);
  const sub = `${p}/my docs`;
  fs.mkdirSync(sub);
  write(`${sub}/deep.md`, '# Deep\n');
  const dragged = `${sub}/deep.md`.replaceAll(' ', '\\ ');
  const { rc, shown } = menu(p, `2\np\n${sub}/nope.md\n'${sub}/deep.md'\nn\n2\n${dragged}\nn\n0\n`);
  assert.equal(rc, 0);
  assert.ok(shown.includes('20) '));
  assert.ok(!shown.includes('21) '));
  assert.ok(shown.includes('見つかりません'));
  assert.ok(isFile(`${sub}/deep.html`));
});

test('menu starts a document and checks', () => {
  const p = temporaryDirectory();
  let { rc } = menu(p, '4\n\n4\nmemo\n0\n', 'en');
  assert.equal(rc, 0);
  assert.ok(isFile(`${p}/doc.md`));
  assert.ok(isFile(`${p}/memo.md`));
  fs.utimesSync(`${p}/memo.md`, 1, 1);
  const checked = menu(p, '5\n1\n0\n');
  assert.equal(checked.rc, 0);
  assert.match(checked.printed, /dockit check: doc\.md — (?:no findings|\d+ findings?) in /);
  assert.deepEqual(fs.readdirSync(p).sort(), ['doc.md', 'memo.md']);
});

const DISPATCH_AT_A_TERMINAL = `
Object.defineProperty(process.stdin, 'isTTY', { value: true });
Object.defineProperty(process.stdout, 'isTTY', { value: true });
const { dispatch } = await import(process.argv[1]);
process.exitCode = await dispatch(JSON.parse(process.argv[2]));
`;

function dispatchAtATerminal(argv, lang) {
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', DISPATCH_AT_A_TERMINAL, `${REPO}/packages/cli/cli/main.js`, JSON.stringify(argv)], {
    cwd: REPO,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf-8',
    env: { ...withoutKeys(process.env, ['CI']), DOCKIT_BROWSER: NO_BROWSER, LC_ALL: lang },
  });
  assert.equal(child.status, 0, child.stderr);
  return child.stdout;
}

test('at a terminal dockit html lists the findings without the agent brief issue 134', () => {
  const p = temporaryDirectory();
  fs.copyFileSync(`${REPO}/tests/fixtures/plain_llm.md`, `${p}/report.md`);
  const printed = dispatchAtATerminal(['html', `${p}/report.md`], 'en_US.UTF-8');
  assert.match(printed.replace(/\x1b\[\d+m/g, ''), /^report\.md — \d+ things to fix\n  No summary at the top \(line 1\): /m);
  assert.ok(!printed.includes('doc-kit brief'), printed);
});

function runWithoutTerminal(args, cwd) {
  return spawnSync(process.execPath, [DOCKIT_JS, ...args], {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf-8',
    env: { ...withoutKeys(process.env, LOCALE_VARIABLES), DOCKIT_BROWSER: NO_BROWSER },
  });
}

describe('results speak the menu language at a terminal and stay plain for scripts', () => {
  const p = temporaryDirectory();
  beforeAll(() => {
    write(`${p}/guide.md`, '# Guide\n\nHello.\n');
    const r = runWithoutTerminal(['html', 'guide.md'], p);
    assert.match(r.stdout, /^built \S*guide\.html \([0-9.]+ KB\) in [0-9.]+ms\n$/, 'scripts may parse this line');
  });
  const commands = [[['html', `${p}/guide.md`], 'guide.html'], [['new', `${p}/n.md`], 'n']];
  for (const [lang, done] of [['ja_JP.UTF-8', 'できました: '], ['en_US.UTF-8', 'Done: ']]) {
    for (const [argv, name] of commands) {
      test(`${lang} ${argv[0]}`, () => {
        const printed = dispatchAtATerminal(argv, lang);
        assert.ok(printed.startsWith(done + name), printed);
        assert.ok(!printed.includes(p), 'a person sees the file name, not the full path');
      });
    }
  }
});

test('the menu shows the help of dockit --help under h and comes back', () => {
  const p = temporaryDirectory();
  for (const lang of ['ja', 'en']) {
    const { rc, shown } = menu(p, 'h\n0\n', lang);
    assert.equal(rc, 0);
    const help = i18nText(lang, 'cli.help.top', { usage: parserUsage('top') });
    assert.ok(shown.includes(`  h) ${i18nText(lang, 'cli.menu.item.help')}\n`), shown);
    assert.ok(shown.includes(help), shown);
    assert.equal(shown.split(i18nText(lang, 'cli.menu.title', { folder: p })).length, 3, 'the menu shows again after the help');
  }
});

test('locale picks the language', () => {
  assert.equal(uiLang({ LANG: 'ja_JP.UTF-8' }), 'ja');
  assert.equal(uiLang({ LC_ALL: 'en_US.UTF-8', LANG: 'ja_JP.UTF-8' }), 'en');
  assert.equal(uiLang({ LC_MESSAGES: 'ja_JP', LANG: 'C' }), 'ja');
  assert.equal(uiLang({}), 'en');
});

const EXIT_MARK = /<dockit exited (\d+)>/;
const shellQuote = text => `'${text.replaceAll("'", `'\\''`)}'`;
const TERMINAL_WRAPPERS = {
  darwin: command => ['script -q /dev/null "$@"', command],
  linux: command => ['script -qec "$1" /dev/null', [command.map(shellQuote).join(' ')]],
};

function fakeOpeners() {
  const bin = temporaryDirectory('dockit-openers-');
  const marker = `${bin}/opened`;
  for (const name of ['open', 'xdg-open']) {
    write(`${bin}/${name}`, `#!/bin/sh\necho "$@" >> '${marker}'\n`);
    fs.chmodSync(`${bin}/${name}`, 0o755);
  }
  return { bin, marker };
}

function spawnInATerminal(args, cwd, openers) {
  const env = withoutKeys(process.env, ['CI', 'LC_ALL', 'LC_MESSAGES', 'NO_COLOR']);
  Object.assign(env, { LANG: 'ja_JP.UTF-8', BROWSER: 'true', DOCKIT_BROWSER: NO_BROWSER, PATH: `${openers.bin}:${process.env.PATH}` });
  const [inTerminal, params] = TERMINAL_WRAPPERS[process.platform]([process.execPath, DOCKIT_JS, ...args]);
  const child = spawn('/bin/sh', ['-c', `cat | { ${inTerminal}; echo "<dockit exited $?>"; }`, 'sh', ...params], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
  return new TerminalSession(child);
}

class TerminalSession {
  constructor(child) {
    this.child = child;
    this.seen = Buffer.alloc(0);
    this.closed = false;
    this.wake = () => {};
    child.stdout.on('data', chunk => this.receive(chunk));
    child.stderr.on('data', chunk => this.receive(chunk));
    child.stdout.on('end', () => this.close());
  }

  receive(chunk) {
    this.seen = Buffer.concat([this.seen, chunk]);
    this.wake();
  }

  close() {
    this.closed = true;
    this.wake();
  }

  text() {
    return this.seen.toString('utf-8');
  }

  type(text) {
    this.child.stdin.write(text);
  }

  forget() {
    this.seen = Buffer.alloc(0);
  }

  nextOutput(ms) {
    return new Promise(resolve => {
      const timer = setTimeout(resolve, ms);
      this.wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }

  async waitFor(found, what) {
    const deadline = Date.now() + 10_000;
    while (!found(this.text())) {
      assert.ok(Date.now() < deadline, `never saw ${what} in:\n${this.text()}`);
      assert.ok(!this.closed, `terminal closed before ${what}:\n${this.text()}`);
      await this.nextOutput(deadline - Date.now());
    }
    return this.text();
  }

  expect(text) {
    return this.waitFor(seen => seen.includes(text), JSON.stringify(text));
  }

  async exitCode() {
    const seen = await this.waitFor(text => EXIT_MARK.test(text), 'the exit code');
    return Number(seen.match(EXIT_MARK)[1]);
  }

  hasExited() {
    return this.child.exitCode !== null || this.child.signalCode !== null;
  }

  killGroup() {
    try {
      process.kill(-this.child.pid, 'SIGKILL');
    } catch {
      this.closed = true;
    }
  }

  async end() {
    const exited = new Promise(resolve => this.child.once('exit', resolve));
    this.child.stdin.end();
    if (this.hasExited()) return;
    const timer = setTimeout(() => this.killGroup(), 5000);
    await exited;
    clearTimeout(timer);
  }
}

async function makeHtmlFromTheMenuInATerminal(td, openers) {
  const term = spawnInATerminal([], td, openers);
  try {
    await term.expect('HTML にする');
    term.type('2\n');
    await term.expect('1) guide.md');
    term.type('1\n');
    await term.expect('できました: guide.html（');
    await term.expect('[Y/n]');
    term.type('n\n');
    term.forget();
    await term.expect('0) ');
    term.type('0\n');
    assert.equal(await term.exitCode(), 0, term.text());
  } finally {
    await term.end();
  }
}

const JS_STACK_FRAME = /\n\s+at .+:\d+:\d+\)?\r?\n/;

async function assertACommandWithoutItsFileAsksWithThePickerAndCtrlCEndsWith130AndNoTraceback(td, openers) {
  const term = spawnInATerminal(['pdf'], td, openers);
  try {
    await term.expect(') guide.md');
    term.type('\x03');
    assert.equal(await term.exitCode(), 130, term.text());
    assert.ok(!term.text().includes('Traceback'), term.text());
    assert.doesNotMatch(term.text(), JS_STACK_FRAME);
  } finally {
    await term.end();
  }
}

test.skipIf(process.platform === 'win32' && 'pseudo-terminals are POSIX only')('dockit in a real terminal makes html from the menu', async () => {
  const td = temporaryDirectory();
  write(`${td}/guide.md`, '# Guide\n\nHello.\n');
  const openers = fakeOpeners();
  await makeHtmlFromTheMenuInATerminal(td, openers);
  assert.ok(fs.readFileSync(`${td}/guide.html`, 'utf-8').includes('<title>Guide</title>'));
  await assertACommandWithoutItsFileAsksWithThePickerAndCtrlCEndsWith130AndNoTraceback(td, openers);
  assert.ok(!fs.existsSync(openers.marker), 'answering n opens nothing');
});

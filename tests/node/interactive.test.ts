import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { test } from 'vitest';
import { parserUsage } from '../../packages/cli/cli/help.ts';
import { uiLang } from '../../packages/cli/cli/lang.ts';
import { i18nText } from '../../packages/cli/studio/js/i18n.ts';
import { NO_BROWSER, REPO, temporaryDirectory } from './run.ts';
import { type MenuResult, menuResultIn } from './schemas/menu-result.ts';
import { environmentWith } from './schemas/repository-environment.ts';

const write = (file: string, text: string): void => fs.writeFileSync(file, text, 'utf-8');
const isFile = (file: string): boolean => fs.existsSync(file) && fs.statSync(file).isFile();

const MENU_CHILD = `
import fs from 'node:fs';
import { Writable } from 'node:stream';
import { runMenu } from ${JSON.stringify(`${REPO}/packages/cli/cli/menu.ts`)};
import { dispatch } from ${JSON.stringify(`${REPO}/packages/cli/cli/main.ts`)};
import { htmlOutputFor } from ${JSON.stringify(`${REPO}/packages/cli/cli/html.ts`)};
const [typed, lang, cwd, resultFile] = process.argv.slice(1);
const lines = typed.split(/(?<=\\n)/);
const shown = [], opened = [];
const input = { readLine: async () => lines.shift() ?? '' };
const output = new Writable({ decodeStrings: false, write: (text, _encoding, done) => { shown.push(text); done(); } });
const rc = await runMenu({ input, output, run: dispatch, cwd, lang, openFile: p => opened.push(p), htmlOutputFor });
fs.writeFileSync(resultFile, JSON.stringify({ rc, shown: shown.join(''), opened }));
`;

interface MenuRun extends MenuResult {
  readonly printed: string;
}

function menu(folder: string, typed: string, lang = 'ja'): MenuRun {
  const scratch = temporaryDirectory('dockit-menu-');
  const printedFile = `${scratch}/printed.txt`;
  const resultFile = `${scratch}/result.json`;
  const printed = fs.openSync(printedFile, 'w');
  try {
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', MENU_CHILD, typed, lang, folder, resultFile], {
      cwd: scratch,
      stdio: ['ignore', printed, printed],
      env: environmentWith({ DOCKIT_BROWSER: NO_BROWSER }, []),
    });
    assert.equal(child.status, 0, fs.readFileSync(printedFile, 'utf-8'));
  } finally {
    fs.closeSync(printed);
  }
  return { ...menuResultIn(resultFile), printed: fs.readFileSync(printedFile, 'utf-8') };
}

const MENU_ITEMS = ['Studio を開く', 'HTML にする', 'PDF にする', '新しい文書を作る', '文章をチェックする'];

function assertTheNewestIsMadeAndOpened(folder: string): void {
  const { code, shown, opened } = menu(folder, '2\n1\n\n0\n');
  assert.equal(code, 0);
  for (const item of MENU_ITEMS) assert.ok(shown.includes(item), item);
  assert.ok(shown.indexOf('1) new.md') < shown.indexOf('2) old.md'), 'newest first');
  assert.ok(isFile(`${folder}/new.html`));
  assert.ok(!fs.existsSync(`${folder}/old.html`));
  assert.deepEqual(opened, [`${folder}/new.html`], 'Enter means yes: open the page');
}

test('menu makes html of the newest file and offers to open it', () => {
  const folder = temporaryDirectory();
  write(`${folder}/old.md`, '# Old\n');
  fs.utimesSync(`${folder}/old.md`, 1, 1);
  write(`${folder}/new.md`, '# New\n');
  assertTheNewestIsMadeAndOpened(folder);
  const { shown, opened } = menu(folder, '2\n2\nn\nq\n', 'en');
  assert.ok(shown.includes('Make HTML'));
  assert.ok(isFile(`${folder}/old.html`));
  assert.deepEqual(opened, []);
});

function assertCtrlDQuitsAnywhere(folder: string): void {
  const exitCodesAfterCtrlD = ['', '2\n', '2\np\n', '4\n'].map(typed => menu(folder, typed).code);
  assert.deepEqual(exitCodesAfterCtrlD, [0, 0, 0, 0], 'Ctrl-D anywhere quits cleanly');
}

test('bad input is asked again and end of input quits', () => {
  const folder = temporaryDirectory();
  write(`${folder}/a.md`, '# A\n');
  const { code, shown } = menu(folder, '9\nabc\n2\n7\nzzz.md\nnotes.txt\n\n\n');
  assert.equal(code, 0);
  assert.ok(shown.split('もう一度').length - 1 >= 2, shown);
  assert.ok(!fs.existsSync(`${folder}/a.html`));
  assertCtrlDQuitsAnywhere(folder);
  const fullWidthDigitsFromAJapaneseIme = '２\n１\nn\n0\n';
  assert.equal(menu(folder, fullWidthDigitsFromAJapaneseIme).code, 0);
  assert.ok(isFile(`${folder}/a.html`));
});

function aFolderOfTwentyFiveAndASubfolder(): readonly [string, string] {
  const folder = temporaryDirectory();
  for (let i = 0; i < 25; i++) write(`${folder}/f${String(i).padStart(2, '0')}.md`, `# F${i}\n`);
  const sub = `${folder}/my docs`;
  fs.mkdirSync(sub);
  write(`${sub}/deep.md`, '# Deep\n');
  return [folder, sub];
}

test('picker takes a typed or dragged path and shows at most twenty', () => {
  const [folder, sub] = aFolderOfTwentyFiveAndASubfolder();
  const dragged = `${sub}/deep.md`.replaceAll(' ', '\\ ');
  const { code, shown } = menu(folder, `2\np\n${sub}/nope.md\n'${sub}/deep.md'\nn\n2\n${dragged}\nn\n0\n`);
  assert.equal(code, 0);
  assert.ok(shown.includes('20) '));
  assert.ok(!shown.includes('21) '));
  assert.ok(shown.includes('見つかりません'));
  assert.ok(isFile(`${sub}/deep.html`));
});

test('menu starts a document and checks', () => {
  const folder = temporaryDirectory();
  const { code } = menu(folder, '4\n\n4\nmemo\n0\n', 'en');
  assert.equal(code, 0);
  assert.ok(isFile(`${folder}/doc.md`));
  assert.ok(isFile(`${folder}/memo.md`));
  fs.utimesSync(`${folder}/memo.md`, 1, 1);
  const checked = menu(folder, '5\n1\n0\n');
  assert.equal(checked.code, 0);
  assert.match(checked.printed, /dockit check: doc\.md — (?:no findings|\d+ findings?) in /);
  assert.deepEqual(fs.readdirSync(folder).sort(), ['doc.md', 'memo.md']);
});

test('the menu shows the help of dockit --help under h and comes back', () => {
  const folder = temporaryDirectory();
  for (const lang of ['ja', 'en']) {
    const { code, shown } = menu(folder, 'h\n0\n', lang);
    assert.equal(code, 0);
    const help = i18nText(lang, 'cli.help.top', { usage: parserUsage('top') });
    assert.ok(shown.includes(`  h) ${i18nText(lang, 'cli.menu.item.help')}\n`), shown);
    assert.ok(shown.includes(help), shown);
    assert.equal(shown.split(i18nText(lang, 'cli.menu.title', { folder })).length, 3, 'the menu shows again after the help');
  }
});

test('locale picks the language', () => {
  assert.equal(uiLang({ LANG: 'ja_JP.UTF-8' }), 'ja');
  assert.equal(uiLang({ LC_ALL: 'en_US.UTF-8', LANG: 'ja_JP.UTF-8' }), 'en');
  assert.equal(uiLang({ LC_MESSAGES: 'ja_JP', LANG: 'C' }), 'ja');
  assert.equal(uiLang({}), 'en');
});

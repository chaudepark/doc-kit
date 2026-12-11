import fs from 'node:fs';
import { test } from 'node:test';
import { PYTHON, REPO, assertSame, inPool, write } from './harness.js';

const PYTHON_MENU = [PYTHON, '-c', `
import io, json, pathlib, sys
import doc_kit.cli, doc_kit.interactive
typed, lang = sys.argv[1:3]
menu, opened = io.StringIO(), []
rc = doc_kit.interactive.run_menu(io.StringIO(typed), menu, doc_kit.cli.dispatch, cwd=pathlib.Path.cwd(), lang=lang, open_file=lambda p: opened.append(str(p)))
pathlib.Path("menu.json").write_text(json.dumps({"rc": rc, "menu": menu.getvalue(), "opened": opened}, ensure_ascii=False, indent=1), encoding="utf-8")
`];

const NODE_MENU = [process.execPath, '--input-type=module', '-e', `
import fs from 'node:fs';
import { runMenu } from '${REPO}/doc_kit/cli/interactive.js';
import { dispatch } from '${REPO}/doc_kit/cli/main.js';
import { htmlOutputFor } from '${REPO}/doc_kit/cli/html.js';
const [typed, lang] = process.argv.slice(1);
const lines = typed.split(/(?<=\\n)/);
const chunks = [], opened = [];
const input = { readLine: async () => lines.shift() ?? '' };
const output = { isTTY: false, write: text => chunks.push(text) };
const rc = await runMenu({ input, output, run: dispatch, cwd: process.cwd(), lang, openFile: p => opened.push(p), htmlOutputFor });
fs.writeFileSync('menu.json', JSON.stringify({ rc, menu: chunks.join(''), opened }, null, 1));
`];

function placeDocuments(cwd) {
  write(`${cwd}/old.md`, '# Old\n\nText.\n');
  fs.utimesSync(`${cwd}/old.md`, 1, 1);
  write(`${cwd}/new.md`, '# New\n\nText.\n');
  fs.writeFileSync(`${cwd}/latin1.md`, Buffer.from([0x23, 0x20, 0xe9, 0x0a]));
  fs.utimesSync(`${cwd}/latin1.md`, 2, 2);
  write(`${cwd}/.hidden.md`, '# Hidden\n');
  write(`${cwd}/notes.txt`, 'not Markdown');
}

const SESSIONS = [
  ['2\n1\n\n0\n', 'ja'],
  ['2\n2\nn\nq\n', 'en'],
  ['9\nabc\n2\n7\nzzz.md\nnotes.txt\n\n\n', 'ja'],
  ['3\n1\ny\n0\n', 'en'],
  ['4\nmy notes\n4\n\n0\n', 'ja'],
  ['5\np\nmissing.md\nold.md\n0\n', 'en'],
  ["5\n'new.md'\nexit\n", 'en'],
  ['２\n１\nいいえ\n０\n', 'ja'],
  ['3\np\n/etc/hosts\n\n\n0\n', 'en'],
  ['2\n3\n0\n', 'en'],
  ['2\n1\nmaybe\nN\n', 'ja'],
  ['', 'en'],
  ['3\n', 'ja'],
];

test(`the no-argument menu asks, runs and opens the same in both CLIs (${SESSIONS.length} typed sessions)`, async () => {
  const session = ([typed, lang]) => assertSame(`menu ${JSON.stringify(typed)} (${lang})`, {
    argv: [typed, lang],
    setup: placeDocuments,
    python: PYTHON_MENU,
    node: NODE_MENU,
  });
  await inPool(SESSIONS, session);
});

test('a folder without documents offers to type a path', async () => {
  await assertSame('menu in an empty folder', { argv: ['2\n\n0\n', 'en'], python: PYTHON_MENU, node: NODE_MENU });
});

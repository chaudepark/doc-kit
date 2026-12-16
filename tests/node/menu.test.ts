import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Writable } from 'node:stream';
import { test } from 'vitest';
import { runMenu } from '../../packages/cli/cli/menu.ts';
import { type CommandLine, REPO, inPool, recordedOutcome, write } from './harness.ts';

const NODE_MENU: CommandLine = [process.execPath, '--input-type=module', '-e', `
import fs from 'node:fs';
import { Writable } from 'node:stream';
import { runMenu } from '${REPO}/packages/cli/cli/menu.ts';
import { dispatch } from '${REPO}/packages/cli/cli/main.ts';
import { htmlOutputFor } from '${REPO}/packages/cli/cli/html.ts';
const [typed, lang] = process.argv.slice(1);
const lines = typed.split(/(?<=\\n)/);
const chunks = [], opened = [];
const input = { readLine: async () => lines.shift() ?? '' };
const output = new Writable({ decodeStrings: false, write: (text, _encoding, done) => { chunks.push(text); done(); } });
const rc = await runMenu({ input, output, run: dispatch, cwd: process.cwd(), lang, openFile: p => opened.push(p), htmlOutputFor });
fs.writeFileSync('menu.json', JSON.stringify({ rc, menu: chunks.join(''), opened }, null, 1));
`];

function placeDocuments(cwd: string): void {
  write(`${cwd}/old.md`, '# Old\n\nText.\n');
  fs.utimesSync(`${cwd}/old.md`, 1, 1);
  write(`${cwd}/new.md`, '# New\n\nText.\n');
  fs.writeFileSync(`${cwd}/latin1.md`, Buffer.from([0x23, 0x20, 0xe9, 0x0a]));
  fs.utimesSync(`${cwd}/latin1.md`, 2, 2);
  write(`${cwd}/.hidden.md`, '# Hidden\n');
  write(`${cwd}/notes.txt`, 'not Markdown');
}

const SESSIONS: ReadonlyArray<readonly [string, string]> = [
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

const session = ([typed, lang]: readonly [string, string]): Promise<unknown> => recordedOutcome(`menu ${JSON.stringify(typed)} (${lang})`, { argv: [typed, lang], setup: placeDocuments, cli: NODE_MENU });

test(`the no-argument menu asks, runs and opens as recorded (${SESSIONS.length} typed sessions)`, () => inPool(SESSIONS, session));

test('a folder without documents offers to type a path', () => recordedOutcome('menu in an empty folder', { argv: ['2\n\n0\n', 'en'], cli: NODE_MENU }));

interface MenuSession {
  readonly code: number;
  readonly menu: string;
}

async function menuSession(typed: string, lang: string): Promise<MenuSession> {
  const lines = typed.split(/(?<=\n)/);
  const chunks: string[] = [];
  const output = new Writable({ decodeStrings: false, write: (text: string, _encoding, done) => { chunks.push(text); done(); } });
  const input = { readLine: async (): Promise<string> => lines.shift() ?? '' };
  const code = await runMenu({ input, output, run: async () => 0, cwd: REPO, lang, openFile: () => {}, htmlOutputFor: (src: string) => src });
  return { code, menu: chunks.join('') };
}

test('the menu offers the writing guide as g and prints it in the menu language issue 137', async () => {
  for (const [lang, source] of [['en', 'docs/syntax.en.md'], ['ja', 'docs/syntax.md']] as const) {
    const { code, menu } = await menuSession('g\n0\n', lang);
    assert.equal(code, 0);
    assert.match(menu, /^ {2}g\) \S/m, `${lang}: the menu lists g`);
    assert.ok(menu.includes(fs.readFileSync(`${REPO}/${source}`, 'utf-8')), `${lang}: g prints ${source}`);
  }
});

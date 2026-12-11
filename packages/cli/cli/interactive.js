import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { i18nText } from '../studio/js/i18n.js';
import { guideText } from './guide.js';
import { parserUsage } from './help.js';
import { CliExit } from './io.js';
import { cliText, isInteractive, uiLang, usesColour } from './lang.js';
import { absolutePath, baseName, isFile, joinPath, pyPath, resolvePath, suffixOf, withSuffix } from './paths.js';
import { formatFixed, pyStrip } from './text.js';

const MD = ['.md', '.markdown'];
const HTML = ['.html', '.htm'];
const PICKER_LIMIT = 20;
const QUIT_ANSWERS_INCLUDING_ENTER = ['', '0', 'q', 'quit', 'exit'];
const EXIT_CODES_THAT_ARE_NOT_A_FAILURE = [0, 1];

const answersIn = text => text.split(',').map(answer => answer.trim().toLowerCase());

export { isInteractive, uiLang };

class EndOfInput extends Error {}

class LineReader {
  constructor(stream) {
    this.stream = stream;
    this.buffered = Buffer.alloc(0);
    this.ended = false;
    this.waiting = null;
    stream.on('data', chunk => this.receive(chunk));
    stream.on('end', () => this.finish());
    stream.pause();
  }

  receive(chunk) {
    this.buffered = Buffer.concat([this.buffered, chunk]);
    this.wake();
  }

  finish() {
    this.ended = true;
    this.wake();
  }

  wake() {
    const waiting = this.waiting;
    this.waiting = null;
    if (waiting) waiting();
  }

  takeLine() {
    const newline = this.buffered.indexOf(0x0a);
    const end = newline >= 0 ? newline + 1 : this.buffered.length;
    const line = this.buffered.subarray(0, end).toString('utf-8');
    this.buffered = this.buffered.subarray(end);
    return line;
  }

  async readLine() {
    while (this.buffered.indexOf(0x0a) < 0 && !this.ended) {
      this.stream.resume();
      await new Promise(resolve => {
        this.waiting = resolve;
      });
      this.stream.pause();
    }
    return this.takeLine();
  }
}

let stdinReader = null;
export const stdinLines = {
  readLine: () => {
    stdinReader = stdinReader ?? new LineReader(process.stdin);
    return stdinReader.readLine();
  },
};

class Terminal {
  constructor(input, output, lang) {
    this.input = input;
    this.output = output;
    this.lang = lang;
    this.color = usesColour(output);
  }

  text(key, params) {
    return i18nText(this.lang, `cli.menu.${key}`, params);
  }

  say(text = '', bold = false) {
    this.output.write((bold && this.color ? `\x1b[1m${text}\x1b[0m` : text) + '\n');
  }

  async ask(prompt) {
    this.output.write(prompt);
    const line = await this.input.readLine();
    if (!line) {
      this.output.write('\n');
      throw new EndOfInput();
    }
    return pyStrip(line);
  }
}

const foldFullwidthDigitsAndCase = text => pyStrip(text.normalize('NFKC')).toLowerCase();

function unquoteTypedOrDraggedPath(text) {
  const t = pyStrip(text);
  if (t.length >= 2 && t[0] === t[t.length - 1] && `'"`.includes(t[0])) return t.slice(1, -1);
  return t.includes('\\ ') ? t.replaceAll('\\ ', ' ') : t;
}

function expandUser(p) {
  return p === '~' || p.startsWith('~/') ? os.homedir() + p.slice(1) : p;
}

function existingFileAtTypedPath(text, cwd) {
  const typed = unquoteTypedOrDraggedPath(text);
  if (!typed) return null;
  const expanded = pyPath(expandUser(typed));
  const p = expanded.startsWith('/') ? expanded : joinPath(cwd, expanded);
  return isFile(p) ? p : null;
}

function newestVisibleFilesFirst(cwd, exts) {
  let names = [];
  try {
    names = fs.readdirSync(cwd);
  } catch {
    names = [];
  }
  const found = names.map(name => joinPath(cwd, name)).filter(p => isFile(p) && exts.includes(suffixOf(p).toLowerCase()) && !baseName(p).startsWith('.'));
  const mtime = p => fs.statSync(p).mtimeMs;
  return found.sort((a, b) => mtime(b) - mtime(a)).slice(0, PICKER_LIMIT);
}

function checkTyped(term, answer, cwd, exts) {
  const p = existingFileAtTypedPath(answer, cwd);
  if (p === null) {
    term.say(term.text('notFound', { path: answer }));
    return null;
  }
  if (!exts.includes(suffixOf(p).toLowerCase())) {
    term.say(term.text('wrongKind', { exts: exts.join(' / ') }));
    return null;
  }
  return p;
}

async function askTypedPathUntilFoundOrBack(term, cwd, exts) {
  for (;;) {
    const answer = await term.ask(term.text('path'));
    if (!answer) return null;
    const chosen = checkTyped(term, answer, cwd, exts);
    if (chosen) return chosen;
  }
}

async function showNumberedFilesAndAsk(term, files, shownExts) {
  term.say(term.text('pick', { exts: shownExts }), true);
  files.forEach((f, i) => term.say(`  ${i + 1}) ${baseName(f)}`));
  term.say(`  p) ${term.text('typePath')}`);
  term.say(`  Enter) ${term.text('back')}`);
  return await term.ask(term.text('choose'));
}

async function fileForMenuAnswer(term, answer, files, cwd, exts) {
  const pick = foldFullwidthDigitsAndCase(answer);
  if (pick === 'p') return await askTypedPathUntilFoundOrBack(term, cwd, exts);
  if (!/^\d+$/.test(pick)) return checkTyped(term, answer, cwd, exts);
  const n = Number.parseInt(pick, 10);
  if (n >= 1 && n <= files.length) return files[n - 1];
  term.say(term.text('again'));
  return null;
}

async function pickFile(term, cwd, exts) {
  const shownExts = exts.join(' / ');
  const files = newestVisibleFilesFirst(cwd, exts);
  if (!files.length) {
    term.say(term.text('noneHere', { exts: shownExts }));
    return await askTypedPathUntilFoundOrBack(term, cwd, exts);
  }
  for (;;) {
    const answer = await showNumberedFilesAndAsk(term, files, shownExts);
    if (!answer) return null;
    const chosen = await fileForMenuAnswer(term, answer, files, cwd, exts);
    if (chosen) return chosen;
  }
}

async function askYes(term, question) {
  for (;;) {
    const answer = foldFullwidthDigitsAndCase(await term.ask(question));
    if (answer === '' || answersIn(term.text('yesAnswers')).includes(answer)) return true;
    if (answersIn(term.text('noAnswers')).includes(answer)) return false;
    term.say(term.text('yesNo'));
  }
}

export function tellWritten(plain, p, size) {
  const line = isInteractive() ? i18nText(uiLang(), 'cli.menu.done', { name: baseName(p), kb: formatFixed(size / 1024, 1) }) : plain;
  process.stdout.write(line + '\n');
}

async function pickedFileOrNothing(exts) {
  try {
    return await pickFile(new Terminal(stdinLines, process.stdout, uiLang()), absolutePath('.'), exts);
  } catch (error) {
    if (error instanceof EndOfInput) return null;
    throw error;
  }
}

export async function needFile(command, exts, example) {
  if (!isInteractive()) {
    process.stderr.write(cliText('cli.error.whichFile', { command, example }) + '\n');
    throw new CliExit('', 2);
  }
  const chosen = await pickedFileOrNothing(exts);
  if (chosen === null) throw new CliExit('', 0);
  return chosen;
}

export function openInDefaultApp(target) {
  const [command, args] = {
    darwin: ['open', [target]],
    win32: ['cmd', ['/c', 'start', '', target]],
  }[process.platform] || ['xdg-open', [target]];
  spawn(command, args, { stdio: 'ignore', detached: true }).unref();
}

const openWithOs = p => openInDefaultApp(pathToFileURL(resolvePath(p)).href);

async function exitCodeOfRun(run, argv) {
  try {
    return await run(argv);
  } catch (error) {
    if (!(error instanceof CliExit)) throw error;
    if (error.message) process.stderr.write(error.message + '\n');
    return error.code;
  }
}

function shortFolder(folder) {
  const home = pyPath(os.homedir());
  if (folder === home) return '~';
  return folder.startsWith(home + '/') ? '~/' + folder.slice(home.length + 1) : folder;
}

class MenuSession {
  constructor(term, run, cwd, openFile, htmlOutputFor) {
    Object.assign(this, { term, run, cwd, openFile, htmlOutputFor });
  }

  async runCommand(...argv) {
    const rc = await exitCodeOfRun(this.run, argv);
    if (!EXIT_CODES_THAT_ARE_NOT_A_FAILURE.includes(rc)) this.term.say(this.term.text('failed'));
    return rc;
  }

  async offerToOpen(rc, result) {
    if (!EXIT_CODES_THAT_ARE_NOT_A_FAILURE.includes(rc) || !isFile(result)) return;
    if (await askYes(this.term, this.term.text('open', { name: baseName(result) }))) this.openFile(result);
  }

  async openStudio() {
    this.term.say(this.term.text('studioStop'));
    await this.runCommand('studio', this.cwd);
  }

  async makeHtml() {
    const src = await pickFile(this.term, this.cwd, MD);
    if (src) await this.offerToOpen(await this.runCommand('html', src), this.htmlOutputFor(src));
  }

  async makePdf() {
    const src = await pickFile(this.term, this.cwd, [...MD, ...HTML]);
    if (src) await this.offerToOpen(await this.runCommand('pdf', src), withSuffix(src, '.pdf'));
  }

  async startNewDocument() {
    const name = (await this.term.ask(this.term.text('name'))) || 'doc.md';
    await this.runCommand('new', joinPath(this.cwd, name));
  }

  showGuide() {
    this.term.output.write(guideText(this.term.lang));
  }

  showHelp() {
    this.term.output.write(i18nText(this.term.lang, 'cli.help.top', { usage: parserUsage('top') }));
  }

  async checkDocument() {
    const src = await pickFile(this.term, this.cwd, [...MD, ...HTML]);
    if (src) await this.runCommand('check', src);
  }
}

const MENU_ITEMS = ['studio', 'html', 'pdf', 'new', 'check'];
const MENU_ACTIONS_BY_NUMBER = {
  1: session => session.openStudio(),
  2: session => session.makeHtml(),
  3: session => session.makePdf(),
  4: session => session.startNewDocument(),
  5: session => session.checkDocument(),
  g: session => session.showGuide(),
  h: session => session.showHelp(),
};

async function showMenuUntilQuit(session) {
  const { term } = session;
  for (;;) {
    term.say(term.text('title', { folder: shortFolder(session.cwd) }), true);
    MENU_ITEMS.forEach((item, i) => term.say(`  ${i + 1}) ${term.text(`item.${item}`)}`));
    term.say(`  g) ${term.text('item.guide')}`);
    term.say(`  h) ${term.text('item.help')}`);
    term.say(`  0) ${term.text('quit')}`);
    const choice = foldFullwidthDigitsAndCase(await term.ask(term.text('choose')));
    if (QUIT_ANSWERS_INCLUDING_ENTER.includes(choice)) return 0;
    const action = Object.hasOwn(MENU_ACTIONS_BY_NUMBER, choice) ? MENU_ACTIONS_BY_NUMBER[choice] : null;
    if (!action) {
      term.say(term.text('again'));
      continue;
    }
    await action(session);
    term.say();
  }
}

export async function runMenu({ input = stdinLines, output = process.stdout, run, cwd = absolutePath('.'), lang = uiLang(), openFile = openWithOs, htmlOutputFor }) {
  const term = new Terminal(input, output, lang);
  try {
    return await showMenuUntilQuit(new MenuSession(term, run, resolvePath(cwd), openFile, htmlOutputFor));
  } catch (error) {
    if (error instanceof EndOfInput) return 0;
    throw error;
  }
}

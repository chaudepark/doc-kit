import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { i18nText } from '../studio/js/i18n.ts';
import { openInDefaultApp } from './browser.ts';
import { pickFile } from './file-picker.ts';
import { HTML_SUFFIXES, MARKDOWN_SUFFIXES } from './files.ts';
import { guideText } from './guide.ts';
import { parserUsage } from './help.ts';
import { CliExit } from './io.ts';
import { uiLang } from './lang.ts';
import { absolutePath, baseName, isFile, joinPath, pyPath, resolvePath, withSuffix } from './paths.ts';
import { EndOfInput, type LineInput, Terminal, askYes, foldFullwidthDigitsAndCase, stdinLines } from './terminal.ts';

export type CommandRun = (argv: string[]) => number | Promise<number>;

interface MenuSetup {
  readonly run: CommandRun;
  readonly cwd: string;
  readonly openFile: (file: string) => void;
  readonly htmlOutputFor: (src: string) => string;
}

export interface MenuOptions {
  readonly input?: LineInput;
  readonly output?: NodeJS.WritableStream;
  readonly run: CommandRun;
  readonly cwd?: string;
  readonly lang?: string;
  readonly openFile?: (file: string) => void;
  readonly htmlOutputFor: (src: string) => string;
}

type MenuAction = (session: MenuSession) => void | Promise<void>;

const PRINTABLE: readonly string[] = [...MARKDOWN_SUFFIXES, ...HTML_SUFFIXES];
const QUIT_ANSWERS_INCLUDING_ENTER: readonly string[] = ['', '0', 'q', 'quit', 'exit'];
const EXIT_CODES_THAT_ARE_NOT_A_FAILURE: readonly number[] = [0, 1];

const openWithOs = (file: string): void => openInDefaultApp(pathToFileURL(resolvePath(file)).href);

async function exitCodeOfRun(run: CommandRun, argv: string[]): Promise<number> {
  try {
    return await run(argv);
  } catch (error) {
    if (!(error instanceof CliExit)) throw error;
    if (error.message) process.stderr.write(error.message + '\n');
    return error.code;
  }
}

function shortFolder(folder: string): string {
  const home = pyPath(os.homedir());
  if (folder === home) return '~';
  return folder.startsWith(home + '/') ? '~/' + folder.slice(home.length + 1) : folder;
}

class MenuSession {
  readonly term: Terminal;
  readonly setup: MenuSetup;

  constructor(term: Terminal, setup: MenuSetup) {
    this.term = term;
    this.setup = setup;
  }

  async runCommand(...argv: string[]): Promise<number> {
    const exitCode = await exitCodeOfRun(this.setup.run, argv);
    if (!EXIT_CODES_THAT_ARE_NOT_A_FAILURE.includes(exitCode)) this.term.say(this.term.text('failed'));
    return exitCode;
  }

  async offerToOpen(exitCode: number, result: string): Promise<void> {
    if (!EXIT_CODES_THAT_ARE_NOT_A_FAILURE.includes(exitCode) || !isFile(result)) return;
    if (await askYes(this.term, this.term.text('open', { name: baseName(result) }))) this.setup.openFile(result);
  }

  pickFile(exts: readonly string[]): Promise<string | null> {
    return pickFile({ term: this.term, cwd: this.setup.cwd, exts });
  }

  async openStudio(): Promise<void> {
    this.term.say(this.term.text('studioStop'));
    await this.runCommand('studio', this.setup.cwd);
  }

  async makeHtml(): Promise<void> {
    const src = await this.pickFile(MARKDOWN_SUFFIXES);
    if (src) await this.offerToOpen(await this.runCommand('html', src), this.setup.htmlOutputFor(src));
  }

  async makePdf(): Promise<void> {
    const src = await this.pickFile(PRINTABLE);
    if (src) await this.offerToOpen(await this.runCommand('pdf', src), withSuffix(src, '.pdf'));
  }

  async startNewDocument(): Promise<void> {
    const name = (await this.term.ask(this.term.text('name'))) || 'doc.md';
    await this.runCommand('new', joinPath(this.setup.cwd, name));
  }

  showGuide(): void {
    this.term.output.write(guideText(this.term.lang));
  }

  showHelp(): void {
    this.term.output.write(i18nText(this.term.lang, 'cli.help.top', { usage: parserUsage('top') }));
  }

  async checkDocument(): Promise<void> {
    const src = await this.pickFile(PRINTABLE);
    if (src) await this.runCommand('check', src);
  }
}

const MENU_ITEMS: readonly string[] = ['studio', 'html', 'pdf', 'new', 'check'];
const MENU_ACTIONS_BY_NUMBER: ReadonlyMap<string, MenuAction> = new Map<string, MenuAction>([
  ['1', session => session.openStudio()],
  ['2', session => session.makeHtml()],
  ['3', session => session.makePdf()],
  ['4', session => session.startNewDocument()],
  ['5', session => session.checkDocument()],
  ['g', session => session.showGuide()],
  ['h', session => session.showHelp()],
]);

function showMenu(term: Terminal, cwd: string): void {
  term.say(term.text('title', { folder: shortFolder(cwd) }), true);
  MENU_ITEMS.forEach((item, index) => term.say(`  ${index + 1}) ${term.text(`item.${item}`)}`));
  term.say(`  g) ${term.text('item.guide')}`);
  term.say(`  h) ${term.text('item.help')}`);
  term.say(`  0) ${term.text('quit')}`);
}

async function actOn(session: MenuSession, choice: string): Promise<void> {
  const action = MENU_ACTIONS_BY_NUMBER.get(choice);
  if (!action) {
    session.term.say(session.term.text('again'));
    return;
  }
  await action(session);
  session.term.say();
}

async function answeredQuit(session: MenuSession): Promise<boolean> {
  const { term } = session;
  showMenu(term, session.setup.cwd);
  const choice = foldFullwidthDigitsAndCase(await term.ask(term.text('choose')));
  if (QUIT_ANSWERS_INCLUDING_ENTER.includes(choice)) return true;
  await actOn(session, choice);
  return false;
}

async function showMenuUntilQuit(session: MenuSession): Promise<number> {
  for (;;) {
    if (await answeredQuit(session)) return 0;
  }
}

export async function runMenu(options: MenuOptions): Promise<number> {
  const { input = stdinLines, output = process.stdout, cwd = absolutePath('.'), lang = uiLang(), openFile = openWithOs } = options;
  const term = new Terminal(input, output, lang);
  try {
    return await showMenuUntilQuit(new MenuSession(term, { run: options.run, cwd: resolvePath(cwd), openFile, htmlOutputFor: options.htmlOutputFor }));
  } catch (error) {
    if (error instanceof EndOfInput) return 0;
    throw error;
  }
}

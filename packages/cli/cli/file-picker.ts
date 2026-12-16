import fs from 'node:fs';
import os from 'node:os';
import { baseName, isFile, joinPath, pyPath, suffixOf } from './paths.ts';
import { type Terminal, foldFullwidthDigitsAndCase } from './terminal.ts';

export interface FilePicking {
  readonly term: Terminal;
  readonly cwd: string;
  readonly exts: readonly string[];
}

const PICKER_LIMIT = 20;
const QUOTES = `'"`;

function unquoteTypedOrDraggedPath(text: string): string {
  const typed = text.trim();
  const first = typed.at(0) ?? '';
  if (typed.length >= 2 && first === typed.at(-1) && QUOTES.includes(first)) return typed.slice(1, -1);
  return typed.includes('\\ ') ? typed.replaceAll('\\ ', ' ') : typed;
}

const expandUser = (typed: string): string => (typed === '~' || typed.startsWith('~/') ? os.homedir() + typed.slice(1) : typed);

function existingFileAtTypedPath(text: string, cwd: string): string | null {
  const typed = unquoteTypedOrDraggedPath(text);
  if (!typed) return null;
  const expanded = pyPath(expandUser(typed));
  const file = expanded.startsWith('/') ? expanded : joinPath(cwd, expanded);
  return isFile(file) ? file : null;
}

function directoryNames(cwd: string): string[] {
  try {
    return fs.readdirSync(cwd);
  } catch {
    return [];
  }
}

const hasOneOf = (exts: readonly string[], file: string): boolean => exts.includes(suffixOf(file).toLowerCase());

function newestVisibleFilesFirst({ cwd, exts }: FilePicking): string[] {
  const found = directoryNames(cwd).map(name => joinPath(cwd, name)).filter(file => isFile(file) && hasOneOf(exts, file) && !baseName(file).startsWith('.'));
  const modified = (file: string): number => fs.statSync(file).mtimeMs;
  return found.sort((first, second) => modified(second) - modified(first)).slice(0, PICKER_LIMIT);
}

function checkTyped({ term, cwd, exts }: FilePicking, answer: string): string | null {
  const file = existingFileAtTypedPath(answer, cwd);
  if (file === null) {
    term.say(term.text('notFound', { path: answer }));
    return null;
  }
  if (!hasOneOf(exts, file)) {
    term.say(term.text('wrongKind', { exts: exts.join(' / ') }));
    return null;
  }
  return file;
}

async function askTypedPathUntilFoundOrBack(picking: FilePicking): Promise<string | null> {
  for (;;) {
    const answer = await picking.term.ask(picking.term.text('path'));
    if (!answer) return null;
    const chosen = checkTyped(picking, answer);
    if (chosen) return chosen;
  }
}

async function showNumberedFilesAndAsk({ term, exts }: FilePicking, files: readonly string[]): Promise<string> {
  term.say(term.text('pick', { exts: exts.join(' / ') }), true);
  files.forEach((file, index) => term.say(`  ${index + 1}) ${baseName(file)}`));
  term.say(`  p) ${term.text('typePath')}`);
  term.say(`  Enter) ${term.text('back')}`);
  return await term.ask(term.text('choose'));
}

async function fileForMenuAnswer(picking: FilePicking, answer: string, files: readonly string[]): Promise<string | null> {
  const pick = foldFullwidthDigitsAndCase(answer);
  if (pick === 'p') return await askTypedPathUntilFoundOrBack(picking);
  if (!/^\d+$/.test(pick)) return checkTyped(picking, answer);
  const chosen = Number.parseInt(pick, 10);
  if (chosen >= 1 && chosen <= files.length) return files[chosen - 1] ?? null;
  picking.term.say(picking.term.text('again'));
  return null;
}

export async function pickFile(picking: FilePicking): Promise<string | null> {
  const files = newestVisibleFilesFirst(picking);
  if (!files.length) {
    picking.term.say(picking.term.text('noneHere', { exts: picking.exts.join(' / ') }));
    return await askTypedPathUntilFoundOrBack(picking);
  }
  for (;;) {
    const answer = await showNumberedFilesAndAsk(picking, files);
    if (!answer) return null;
    const chosen = await fileForMenuAnswer(picking, answer, files);
    if (chosen) return chosen;
  }
}

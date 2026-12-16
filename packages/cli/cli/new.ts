import fs from 'node:fs';
import { newDocumentTemplate } from '../studio/js/compiler.ts';
import { type ArgValues, argText } from './args.ts';
import { MARKDOWN_SUFFIXES, freePath } from './files.ts';
import { tellWritten } from './interactive.ts';
import { errorCodeOf } from './io.ts';
import { cliText, uiLang } from './lang.ts';
import { baseName, parentOf, pyPath, suffixOf, withName } from './paths.ts';

function openNewFile(file: string): number | null {
  try {
    return fs.openSync(file, 'wx');
  } catch (error) {
    if (errorCodeOf(error) === 'EEXIST') return null;
    throw error;
  }
}

function writeFileThatMustNotExistYet(file: string, text: string): boolean {
  const descriptor = openNewFile(file);
  if (descriptor === null) return false;
  try {
    fs.writeFileSync(descriptor, text, 'utf-8');
  } finally {
    fs.closeSync(descriptor);
  }
  return true;
}

function writeToFirstFreePath(file: string, text: string): string {
  for (;;) {
    const free = freePath(file);
    if (writeFileThatMustNotExistYet(free, text)) return free;
  }
}

export function cmdNew(args: ArgValues): number {
  const named = pyPath(argText(args, 'name') || 'doc.md');
  const out = MARKDOWN_SUFFIXES.includes(suffixOf(named).toLowerCase()) ? named : withName(named, baseName(named) + '.md');
  const template = newDocumentTemplate(uiLang());
  fs.mkdirSync(parentOf(out), { recursive: true });
  const written = writeToFirstFreePath(out, template);
  tellWritten(cliText('cli.new.created', { path: written }), written, Buffer.byteLength(template, 'utf-8'));
  return 0;
}

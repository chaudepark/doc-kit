import fs from 'node:fs';
import { tellWritten } from './interactive.js';
import { cliText, uiLang } from './lang.js';
import { absolutePath, baseName, parentOf, pyPath, suffixOf, withName } from './paths.js';
import { freePath } from './files.js';
import { MD_EXTS } from './html.js';
import { newDocumentTemplate } from '../studio/js/compiler.js';

function writeFileThatMustNotExistYet(file, text) {
  try {
    fs.writeFileSync(file, text, { encoding: 'utf-8', flag: 'wx' });
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  }
}

function writeToFirstFreePath(file, text) {
  for (;;) {
    const free = freePath(file);
    if (writeFileThatMustNotExistYet(free, text)) return free;
  }
}

export function cmdNew(args) {
  const named = pyPath(args.name || 'doc.md');
  const out = MD_EXTS.includes(suffixOf(named).toLowerCase()) ? named : withName(named, baseName(named) + '.md');
  const template = newDocumentTemplate(uiLang());
  fs.mkdirSync(parentOf(out), { recursive: true });
  const written = writeToFirstFreePath(out, template);
  tellWritten(cliText('cli.new.created', { path: written }), written, Buffer.byteLength(template, 'utf-8'));
  return 0;
}

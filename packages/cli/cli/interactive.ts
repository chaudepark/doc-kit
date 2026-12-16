import { i18nText } from '../studio/js/i18n.ts';
import { pickFile } from './file-picker.ts';
import { CliExit } from './io.ts';
import { cliText, isInteractive, uiLang } from './lang.ts';
import { absolutePath, baseName } from './paths.ts';
import { EndOfInput, Terminal, stdinLines } from './terminal.ts';

export function tellWritten(plain: string, file: string, size: number): void {
  const line = isInteractive() ? i18nText(uiLang(), 'cli.menu.done', { name: baseName(file), kb: (size / 1024).toFixed(1) }) : plain;
  process.stdout.write(line + '\n');
}

async function pickedFileOrNothing(exts: readonly string[]): Promise<string | null> {
  try {
    return await pickFile({ term: new Terminal(stdinLines, process.stdout, uiLang()), cwd: absolutePath('.'), exts });
  } catch (error) {
    if (error instanceof EndOfInput) return null;
    throw error;
  }
}

export async function needFile(command: string, exts: readonly string[], example: string): Promise<string> {
  if (!isInteractive()) {
    process.stderr.write(cliText('cli.error.whichFile', { command, example }) + '\n');
    throw new CliExit('', 2);
  }
  const chosen = await pickedFileOrNothing(exts);
  if (chosen === null) throw new CliExit('', 0);
  return chosen;
}

import { fail } from './io.ts';
import { cliText } from './lang.ts';
import { exists, isDir, isSameFile, isSymlink, joinPath, pyPath, stemOf, suffixOf, withName } from './paths.ts';

export const normFilenameKey = (name: string): string => name.normalize('NFC').toUpperCase().toLowerCase();

function outputPathFromArgument(rawOut: string, defaultFilename: string, command: string): string {
  const candidate = pyPath(rawOut);
  if (!rawOut.endsWith('/') && !isDir(candidate)) return candidate;
  if (exists(candidate) && !isDir(candidate)) throw fail(cliText('cli.error.outputDirIsFile', { command, path: candidate }));
  return joinPath(candidate, defaultFilename);
}

export interface OutputRequest {
  readonly rawOut: string | null | undefined;
  readonly defaultPath: string;
  readonly defaultFilename: string;
  readonly command: string;
}

export function resolveOutputPath({ rawOut, defaultPath, defaultFilename, command }: OutputRequest): string {
  const outPath = rawOut ? outputPathFromArgument(rawOut, defaultFilename, command) : defaultPath;
  if (isDir(outPath)) throw fail(cliText('cli.error.outputIsDir', { command, path: outPath }));
  return outPath;
}

export function guardOutputNotInput(outPath: string, inputs: readonly string[], command: string): void {
  if (inputs.some(src => isSameFile(outPath, src))) throw fail(cliText('cli.error.overwritesInput', { command, path: outPath }));
}

export const MARKDOWN_SUFFIXES: readonly string[] = ['.md', '.markdown'];
export const HTML_SUFFIXES: readonly string[] = ['.html', '.htm'];

export function refuseMarkdownOutput(outPath: string, command: string): void {
  if (MARKDOWN_SUFFIXES.includes(suffixOf(outPath).toLowerCase())) throw fail(cliText('cli.error.markdownOutput', { command, path: outPath }));
}

const pathIsTaken = (file: string): boolean => exists(file) || isSymlink(file);

export function freePath(file: string): string {
  if (!pathIsTaken(file)) return file;
  for (let copy = 2; ; copy++) {
    const sibling = withName(file, `${stemOf(file)}-${copy}${suffixOf(file)}`);
    if (!pathIsTaken(sibling)) return sibling;
  }
}

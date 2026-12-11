import { fail } from './io.js';
import { exists, isDir, isSameFile, isSymlink, joinPath, pyPath, stemOf, suffixOf, withName } from './paths.js';

export const normFilenameKey = name => name.normalize('NFC').toUpperCase().toLowerCase();

function outputPathFromArgument(rawOut, defaultFilename, command) {
  const candidate = pyPath(rawOut);
  if (!rawOut.endsWith('/') && !isDir(candidate)) return candidate;
  if (exists(candidate) && !isDir(candidate)) throw fail(`dockit ${command}: output directory path is an existing file: ${candidate}`);
  return joinPath(candidate, defaultFilename);
}

export function resolveOutputPath(rawOut, defaultPath, defaultFilename, command) {
  const outPath = rawOut ? outputPathFromArgument(rawOut, defaultFilename, command) : defaultPath;
  if (isDir(outPath)) throw fail(`dockit ${command}: output path is an existing directory: ${outPath}`);
  return outPath;
}

export function guardOutputNotInput(outPath, inputs, command) {
  if (inputs.some(src => isSameFile(outPath, src))) throw fail(`dockit ${command}: output path must not overwrite input file: ${outPath}`);
}

export const MARKDOWN_SUFFIXES = ['.md', '.markdown'];

export function refuseMarkdownOutput(outPath, command) {
  if (MARKDOWN_SUFFIXES.includes(suffixOf(outPath).toLowerCase())) {
    throw fail(`dockit ${command}: will not write into a Markdown file: ${outPath} (name the output .html or .xml)`);
  }
}

const pathIsTaken = p => exists(p) || isSymlink(p);

export function freePath(p) {
  if (!pathIsTaken(p)) return p;
  for (let n = 2; ; n++) {
    const sibling = withName(p, `${stemOf(p)}-${n}${suffixOf(p)}`);
    if (!pathIsTaken(sibling)) return sibling;
  }
}

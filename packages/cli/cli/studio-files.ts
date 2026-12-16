import fs from 'node:fs';
import { MARKDOWN_SUFFIXES } from './files.ts';
import { cliText } from './lang.ts';
import { isDir, isFile, isSymlink, joinPath, pyPath, resolvePath, suffixOf } from './paths.ts';

export interface ListedFile {
  readonly name: string;
  readonly path: string;
}

interface Listing {
  readonly rootDir: string;
  readonly items: ListedFile[];
}

interface ResolvedFile {
  readonly candidate: string;
  readonly parts: readonly string[];
}

export class StudioFileRefused extends Error {}

const STUDIO_EXCLUDED_DIRS: readonly string[] = ['node_modules', 'target', 'dist'];
const STUDIO_MAX_LISTED_FILES = 300;

const casefold = (text: string): string => text.toUpperCase().toLowerCase();
const byCodePoint = (first: string, second: string): number => Buffer.compare(Buffer.from(first, 'utf-8'), Buffer.from(second, 'utf-8'));
const isMarkdownName = (name: string): boolean => MARKDOWN_SUFFIXES.includes(suffixOf(name).toLowerCase());

const isAbsolutePathText = (rawPath: string): boolean => rawPath !== '' && !rawPath.includes('\0') && rawPath.startsWith('/');

export function relativeParts(root: string, file: string): string[] | null {
  if (file === root) return [];
  const prefix = root === '/' ? '/' : `${root}/`;
  return file.startsWith(prefix) ? file.slice(prefix.length).split('/') : null;
}

const relativeToRootUnlessSymlink = (rootDir: string, rawPath: string): string[] | null => (isSymlink(rawPath) ? null : relativeParts(rootDir, rawPath));

function hasSymlinkedComponent(rootDir: string, relativePartsOfPath: readonly string[]): boolean {
  let current = rootDir;
  for (const part of relativePartsOfPath) {
    current = joinPath(current, part);
    if (isSymlink(current)) return true;
  }
  return false;
}

function resolveThroughRealDirectories(rootDir: string, rawPath: string, rawParts: readonly string[]): ResolvedFile | null {
  if (hasSymlinkedComponent(rootDir, rawParts)) return null;
  try {
    const candidate = pyPath(fs.realpathSync(rawPath));
    const parts = relativeParts(rootDir, candidate);
    return parts === null ? null : { candidate, parts };
  } catch {
    return null;
  }
}

const isHiddenOrExcludedName = (part: string): boolean => part.startsWith('.') || STUDIO_EXCLUDED_DIRS.includes(casefold(part));

function isVisibleMarkdownFile({ candidate, parts }: ResolvedFile): boolean {
  if (!parts.length || parts.some(isHiddenOrExcludedName)) return false;
  return isMarkdownName(candidate) && isFile(candidate);
}

export function resolveAllowedMd(rootDir: string, rawText: string): string | null {
  if (!isAbsolutePathText(rawText)) return null;
  const rawPath = pyPath(rawText);
  const rawParts = relativeToRootUnlessSymlink(rootDir, rawPath);
  if (rawParts === null || !rawParts.length || rawParts.includes('..')) return null;
  const resolved = resolveThroughRealDirectories(rootDir, rawPath, rawParts);
  return resolved !== null && isVisibleMarkdownFile(resolved) ? resolved.candidate : null;
}

function directoryEntries(directory: string): string[] {
  try {
    return fs.readdirSync(directory);
  } catch {
    return [];
  }
}

export const listedFile = (rootDir: string, file: string): ListedFile => ({ name: (relativeParts(rootDir, file) ?? []).join('/'), path: file });

function addMarkdownItems(listing: Listing, directory: string, filenames: readonly string[]): void {
  for (const name of [...filenames].sort(byCodePoint)) {
    if (listing.items.length >= STUDIO_MAX_LISTED_FILES) return;
    const file = isMarkdownName(name) ? resolveAllowedMd(listing.rootDir, joinPath(directory, name)) : null;
    if (file !== null) listing.items.push(listedFile(listing.rootDir, file));
  }
}

function walkMarkdown(listing: Listing, directory: string): void {
  const names = directoryEntries(directory);
  const dirnames = new Set(names.filter(name => isDir(joinPath(directory, name))));
  const visibleDirs = [...dirnames].filter(name => !isHiddenOrExcludedName(name) && !isSymlink(joinPath(directory, name))).sort(byCodePoint);
  addMarkdownItems(listing, directory, names.filter(name => !dirnames.has(name)));
  for (const name of visibleDirs) {
    if (listing.items.length >= STUDIO_MAX_LISTED_FILES) return;
    walkMarkdown(listing, joinPath(directory, name));
  }
}

export function listMarkdownFiles(rootDir: string): ListedFile[] {
  const listing: Listing = { rootDir, items: [] };
  walkMarkdown(listing, rootDir);
  return listing.items;
}

export function resolveActiveFile(rootDir: string, activeFile: string | null): string | null {
  if (activeFile === null) return null;
  if (isSymlink(activeFile)) throw new StudioFileRefused(cliText('cli.studio.symlinkRefused', { path: pyPath(activeFile) }));
  const resolvedActive = resolveAllowedMd(rootDir, resolvePath(activeFile));
  if (resolvedActive === null) throw new StudioFileRefused(cliText('cli.studio.fileRefused', { path: pyPath(activeFile) }));
  return resolvedActive;
}

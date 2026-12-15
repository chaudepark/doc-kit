import fs from 'node:fs';
import path from 'node:path';

function rootOf(text: string): string {
  if (text.startsWith('//') && !text.startsWith('///')) return '//';
  if (text.startsWith('/')) return '/';
  return '';
}

export function pyPath(raw: unknown): string {
  const text = String(raw);
  const root = rootOf(text);
  const parts = text.split('/').filter(part => part && part !== '.');
  const joined = root + parts.join('/');
  return joined || '.';
}

const isRoot = (normal: string): boolean => normal === '/' || normal === '//';

export const baseName = (file: string): string => (isRoot(pyPath(file)) ? '' : (pyPath(file).split('/').at(-1) ?? '').replace(/^\.$/, ''));

function stemEnd(name: string): number {
  const dot = name.lastIndexOf('.');
  return dot >= 0 && name.slice(0, dot).replace(/^\.+/, '') ? dot : name.length;
}

export const suffixOf = (file: string): string => baseName(file).slice(stemEnd(baseName(file)));
export const stemOf = (file: string): string => baseName(file).slice(0, stemEnd(baseName(file)));

export function parentOf(file: string): string {
  const normal = pyPath(file);
  const slash = normal.lastIndexOf('/');
  if (slash < 0) return '.';
  if (slash === 0) return '/';
  return normal.startsWith('//') && slash === 1 ? '//' : normal.slice(0, slash);
}

export function joinPath(base: string, name: string): string {
  if (name.startsWith('/')) return pyPath(name);
  return pyPath(pyPath(base) === '.' ? name : `${pyPath(base)}/${name}`);
}

export const withName = (file: string, name: string): string => joinPath(parentOf(file), name);
export const withSuffix = (file: string, suffix: string): string => withName(file, stemOf(file) + suffix);

export const absolutePath = (file: string): string => pyPath(path.resolve(file));

export function exists(file: string): boolean {
  return fs.existsSync(file);
}

export function isFile(file: string): boolean {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

export function isDir(file: string): boolean {
  try {
    return fs.statSync(file).isDirectory();
  } catch {
    return false;
  }
}

export function isSymlink(file: string): boolean {
  try {
    return fs.lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}

function realpathOfLongestExistingPrefix(absolute: string): string {
  const parts = absolute.split('/').filter(Boolean);
  for (let keep = parts.length; keep > 0; keep--) {
    const head = '/' + parts.slice(0, keep).join('/');
    if (!fs.existsSync(head)) continue;
    return pyPath([fs.realpathSync(head), ...parts.slice(keep)].join('/'));
  }
  return pyPath(absolute);
}

export function resolvePath(file: string): string {
  return realpathOfLongestExistingPrefix(path.resolve(file));
}

function sameInode(first: string, second: string): boolean {
  try {
    const one = fs.statSync(first);
    const other = fs.statSync(second);
    return one.dev === other.dev && one.ino === other.ino;
  } catch {
    return false;
  }
}

export function isSameFile(first: string, second: string): boolean {
  return sameInode(first, second) || resolvePath(first) === resolvePath(second);
}

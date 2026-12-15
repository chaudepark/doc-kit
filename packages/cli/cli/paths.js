import fs from 'node:fs';
import path from 'node:path';

function rootOf(text) {
  if (text.startsWith('//') && !text.startsWith('///')) return '//';
  if (text.startsWith('/')) return '/';
  return '';
}

export function pyPath(raw) {
  const text = String(raw);
  const root = rootOf(text);
  const parts = text.split('/').filter(part => part && part !== '.');
  const joined = root + parts.join('/');
  return joined || '.';
}

export const baseName = p => (pyPath(p) === '/' || pyPath(p) === '//' ? '' : pyPath(p).split('/').pop().replace(/^\.$/, ''));

function stemEnd(name) {
  const dot = name.lastIndexOf('.');
  return dot >= 0 && name.slice(0, dot).replace(/^\.+/, '') ? dot : name.length;
}

export const suffixOf = p => baseName(p).slice(stemEnd(baseName(p)));
export const stemOf = p => baseName(p).slice(0, stemEnd(baseName(p)));

export function parentOf(p) {
  const normal = pyPath(p);
  const at = normal.lastIndexOf('/');
  if (at < 0) return '.';
  if (at === 0) return '/';
  return normal.startsWith('//') && at === 1 ? '//' : normal.slice(0, at);
}

export function joinPath(base, name) {
  if (name.startsWith('/')) return pyPath(name);
  return pyPath(pyPath(base) === '.' ? name : `${pyPath(base)}/${name}`);
}

export const withName = (p, name) => joinPath(parentOf(p), name);
export const withSuffix = (p, suffix) => withName(p, stemOf(p) + suffix);

export const absolutePath = p => pyPath(path.resolve(p));

export function exists(p) {
  return fs.existsSync(p);
}

export function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

export function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export function isSymlink(p) {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

function realpathOfLongestExistingPrefix(absolute) {
  const parts = absolute.split('/').filter(Boolean);
  for (let keep = parts.length; keep > 0; keep--) {
    const head = '/' + parts.slice(0, keep).join('/');
    if (!fs.existsSync(head)) continue;
    return pyPath([fs.realpathSync(head), ...parts.slice(keep)].join('/'));
  }
  return pyPath(absolute);
}

export function resolvePath(p) {
  return realpathOfLongestExistingPrefix(path.resolve(p));
}

function sameInode(a, b) {
  try {
    const x = fs.statSync(a), y = fs.statSync(b);
    return x.dev === y.dev && x.ino === y.ino;
  } catch {
    return false;
  }
}

export function isSameFile(a, b) {
  return sameInode(a, b) || resolvePath(a) === resolvePath(b);
}

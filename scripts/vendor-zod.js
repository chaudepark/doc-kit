#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
export const ZOD_SOURCE = `${REPO}/node_modules/zod`;
export const ZOD_VENDOR = `${REPO}/packages/cli/vendor/zod`;
export const ENTRIES = ['index.js', 'index.d.ts'];
export const LICENSE = 'LICENSE';
const RELATIVE_SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["'](\.{1,2}\/[^"']+)["']/g;

export class VendorFailure extends Error {}

const declarationOf = (rel, target) => (rel.endsWith('.d.ts') ? target.replace(/\.js$/, '.d.ts') : target);

export function relativeImports(rel, source) {
  return [...source.matchAll(RELATIVE_SPECIFIER)].map(([, spec]) => declarationOf(rel, path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec))));
}

export function moduleClosure(root, entries = ENTRIES) {
  const seen = new Set();
  const queue = [...entries];
  while (queue.length) {
    const rel = queue.pop();
    if (seen.has(rel)) continue;
    if (rel.startsWith('..') || !fs.existsSync(`${root}/${rel}`)) throw new VendorFailure(`${rel} is imported but not in ${root}`);
    seen.add(rel);
    queue.push(...relativeImports(rel, fs.readFileSync(`${root}/${rel}`, 'utf-8')));
  }
  return [...seen].sort();
}

export function pinnedVersion() {
  const pinned = JSON.parse(fs.readFileSync(`${REPO}/package.json`, 'utf-8')).devDependencies?.zod;
  if (!/^\d+\.\d+\.\d+$/.test(pinned ?? '')) throw new VendorFailure(`package.json pins no exact zod version: ${pinned}`);
  return pinned;
}

function installedVersion() {
  const manifest = `${ZOD_SOURCE}/package.json`;
  if (!fs.existsSync(manifest)) throw new VendorFailure(`${manifest} is missing: run make deps`);
  return JSON.parse(fs.readFileSync(manifest, 'utf-8')).version;
}

export function vendorZod(from = ZOD_SOURCE, to = ZOD_VENDOR) {
  const files = [...moduleClosure(from), LICENSE];
  fs.rmSync(to, { recursive: true, force: true });
  for (const rel of files) {
    fs.mkdirSync(path.dirname(`${to}/${rel}`), { recursive: true });
    fs.copyFileSync(`${from}/${rel}`, `${to}/${rel}`);
  }
  return files;
}

export function main() {
  try {
    const pinned = pinnedVersion();
    const installed = installedVersion();
    if (installed !== pinned) throw new VendorFailure(`node_modules holds zod ${installed}, package.json pins ${pinned}: run make deps`);
    const files = vendorZod();
    console.log(`vendored zod ${pinned} -> ${path.relative(REPO, ZOD_VENDOR)}/ (${files.length} files)`);
    return 0;
  } catch (error) {
    if (!(error instanceof VendorFailure)) throw error;
    console.error(`vendor-zod: ${error.message}`);
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();

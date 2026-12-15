#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const USAGE = `Run a build and fail when it changes any file in the working tree.

Usage: check-drift.js BUILD-COMMAND [ARG...]   (make check-drift: make build)
Changes made before the build are left alone, so it runs on a tree with uncommitted work.
`;

const git = (...args) => execFileSync('git', args, { encoding: 'utf-8' });
const isFile = file => fs.statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

export function snapshot(root) {
  const entries = git('status', '--porcelain=v1', '-z', '--untracked-files=all').split('\0');
  const state = new Map();
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!entry) continue;
    const code = entry.slice(0, 2), file = entry.slice(3);
    if (code.includes('R') || code.includes('C')) i += 1;
    const full = path.join(root, file);
    state.set(file, code + (isFile(full) ? sha256(full) : ''));
  }
  return state;
}

export function main(build) {
  if (!build.length) {
    console.error(USAGE);
    return 2;
  }
  const root = git('rev-parse', '--show-toplevel').trim();
  const before = snapshot(root);
  const run = spawnSync(build[0], build.slice(1), { stdio: 'inherit' });
  if (run.error) {
    console.error(`error: ${run.error.message}`);
    return 127;
  }
  if (run.status !== 0) return run.status ?? 1;
  const after = snapshot(root);
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter(p => before.get(p) !== after.get(p)).sort();
  if (changed.length) {
    console.error([`error: \`${build.join(' ')}\` changed files; commit what it builds:`, ...changed].join('\n  '));
    return 1;
  }
  console.log(`ok: \`${build.join(' ')}\` changed nothing`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));

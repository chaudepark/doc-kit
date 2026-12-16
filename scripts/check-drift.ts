#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { commandArguments } from './schemas/command-line.ts';
import { statusEntries } from './schemas/git-output.ts';

const USAGE = `Run a build and fail when it changes any file in the working tree.

Usage: check-drift.ts BUILD-COMMAND [ARG...]   (make check-drift: make build)
Changes made before the build are left alone, so it runs on a tree with uncommitted work.
`;

const git = (...gitArguments: string[]): string => execFileSync('git', gitArguments, { encoding: 'utf-8' });
const isFile = (file: string): boolean => fs.statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
const sha256 = (file: string): string => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

export function snapshot(root: string): Map<string, string> {
  const state = new Map<string, string>();
  for (const { code, path: file } of statusEntries(git('status', '--porcelain=v1', '-z', '--untracked-files=all'))) {
    const full = path.join(root, file);
    state.set(file, code + (isFile(full) ? sha256(full) : ''));
  }
  return state;
}

function changedBetween(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): string[] {
  return [...new Set([...before.keys(), ...after.keys()])].filter(file => before.get(file) !== after.get(file)).sort();
}

function buildExitCode(command: string, buildArguments: readonly string[]): number {
  const run = spawnSync(command, buildArguments, { stdio: 'inherit' });
  if (run.error !== undefined) {
    console.error(`error: ${run.error.message}`);
    return 127;
  }
  return run.status === 0 ? 0 : (run.status ?? 1);
}

function reportedDrift(build: readonly string[], changed: readonly string[]): number {
  if (changed.length > 0) {
    console.error([`error: \`${build.join(' ')}\` changed files; commit what it builds:`, ...changed].join('\n  '));
    return 1;
  }
  console.log(`ok: \`${build.join(' ')}\` changed nothing`);
  return 0;
}

export function main(build: readonly string[]): number {
  const [command, ...buildArguments] = build;
  if (command === undefined) {
    console.error(USAGE);
    return 2;
  }
  const root = git('rev-parse', '--show-toplevel').trim();
  const before = snapshot(root);
  const built = buildExitCode(command, buildArguments);
  if (built !== 0) return built;
  return reportedDrift(build, changedBetween(before, snapshot(root)));
}

if (import.meta.main) process.exitCode = main(commandArguments());

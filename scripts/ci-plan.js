#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const LINUX = 'ubuntu-22.04';
const MACOS = 'macos-latest';
const WINDOWS = 'windows-latest';
const EVERY_OS = [LINUX, MACOS, WINDOWS];

const RUST_BUILD_INPUT_FILES = new Set([
  'Cargo.toml',
  'Cargo.lock',
  'rust-toolchain.toml',
  'rustfmt.toml',
  'clippy.toml',
  'deny.toml',
  '.config/nextest.toml',
  '.gitattributes',
  'scripts/bundle-macos-app.js',
  'scripts/collect-release-assets.js',
]);
const RUST_BUILD_INPUT_FOLDERS = ['crates/', 'apps/desktop/', 'packages/cli/'];
const CI_PLUMBING_FILES = new Set(['Makefile', '.github/workflows/test.yml', 'scripts/ci-plan.js']);
const ZERO_SHA = '0'.repeat(40);

const touchesRustBuild = paths => paths.some(p => RUST_BUILD_INPUT_FILES.has(p) || RUST_BUILD_INPUT_FOLDERS.some(dir => p.startsWith(dir)));
const touchesCiPlumbing = paths => paths.some(p => CI_PLUMBING_FILES.has(p));

export function rustRunnerOses(event, changedPaths) {
  if (event === 'workflow_dispatch' || changedPaths === null) return [...EVERY_OS];
  if (touchesRustBuild(changedPaths)) return event === 'pull_request' ? [...EVERY_OS] : [LINUX, WINDOWS];
  if (touchesCiPlumbing(changedPaths)) return [LINUX];
  return [];
}

export function changedPathsBetween(base, head) {
  if (!base || base === ZERO_SHA) return null;
  const diff = spawnSync('git', ['diff', '--name-only', `${base}..${head}`], { encoding: 'utf-8' });
  if (diff.status !== 0) return null;
  return diff.stdout.split(/\r?\n/).filter(Boolean);
}

export function main(env = process.env) {
  const event = env.EVENT_NAME ?? 'workflow_dispatch';
  const base = event === 'pull_request' ? env.PR_BASE : env.PUSH_BEFORE;
  const oses = rustRunnerOses(event, changedPathsBetween(base, env.HEAD_SHA ?? 'HEAD'));
  const line = `rust_os=[${oses.map(os => JSON.stringify(os)).join(', ')}]`;
  console.log(line);
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `${line}\n`, 'utf-8');
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();

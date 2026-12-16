#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { type CiPlanEnvironment, ciPlanEnvironment } from './schemas/ci-plan.ts';
import { nameLines } from './schemas/git-output.ts';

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
  'scripts/bundle-macos-app.ts',
  'scripts/collect-release-assets.ts',
  'scripts/schemas/desktop.ts',
]);
const RUST_BUILD_INPUT_FOLDERS = ['crates/', 'apps/desktop/', 'packages/cli/'];
const CI_PLUMBING_FILES = new Set(['Makefile', '.github/workflows/test.yml', 'scripts/ci-plan.ts', 'scripts/schemas/ci-plan.ts']);
const ZERO_SHA = '0'.repeat(40);

const touchesRustBuild = (paths: readonly string[]): boolean =>
  paths.some(changed => RUST_BUILD_INPUT_FILES.has(changed) || RUST_BUILD_INPUT_FOLDERS.some(folder => changed.startsWith(folder)));
const touchesCiPlumbing = (paths: readonly string[]): boolean => paths.some(changed => CI_PLUMBING_FILES.has(changed));

export function rustRunnerOses(event: string, changedPaths: readonly string[] | null): string[] {
  if (event === 'workflow_dispatch' || changedPaths === null) return [...EVERY_OS];
  if (touchesRustBuild(changedPaths)) return event === 'pull_request' ? [...EVERY_OS] : [LINUX, WINDOWS];
  if (touchesCiPlumbing(changedPaths)) return [LINUX];
  return [];
}

export function changedPathsBetween(base: string | undefined, head: string): string[] | null {
  if (!base || base === ZERO_SHA) return null;
  const diff = spawnSync('git', ['diff', '--name-only', `${base}..${head}`], { encoding: 'utf-8' });
  if (diff.status !== 0) return null;
  return nameLines(diff.stdout);
}

export function main(environment: CiPlanEnvironment = ciPlanEnvironment()): number {
  const oses = rustRunnerOses(environment.event, changedPathsBetween(environment.base, environment.head));
  const line = `rust_os=[${oses.map(name => JSON.stringify(name)).join(', ')}]`;
  console.log(line);
  if (environment.githubOutput) fs.appendFileSync(environment.githubOutput, `${line}\n`, 'utf-8');
  return 0;
}

if (import.meta.main) process.exitCode = main();

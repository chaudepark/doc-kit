#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REPO } from './repository.ts';
import { packedFilesOf } from './schemas/package-manifest.ts';

export const PACKAGE_DIR = `${REPO}/packages/cli`;
export const DIST_DIR = `${PACKAGE_DIR}/dist`;
export const BUILD_TSCONFIG = `${REPO}/tsconfig.build.json`;
const TSC = `${REPO}/node_modules/.bin/tsc`;

export class BuildFailure extends Error {}

export function compileTypeScript(outDir: string): void {
  if (!fs.existsSync(TSC)) throw new BuildFailure(`${TSC} is missing: run make deps`);
  const run = spawnSync(TSC, ['-p', BUILD_TSCONFIG, '--outDir', outDir, '--pretty', 'false'], { cwd: REPO, encoding: 'utf-8' });
  if (run.status !== 0) throw new BuildFailure(`tsc -p tsconfig.build.json failed:\n${run.stdout}${run.stderr}`);
}

export function withCompiledSources<Result>(use: (compiledDir: string) => Result): Result {
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'dockit-tsc-'));
  try {
    compileTypeScript(staging);
    return use(staging);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

const globbed = (pattern: string, cwd: string): string[] => fs.globSync(pattern, { cwd }).filter(rel => fs.statSync(path.join(cwd, rel)).isFile());

function matchedFiles(pattern: string, compiledDir: string, packageDir: string): Map<string, string> {
  const compiled = globbed(pattern, compiledDir).map(rel => [rel, path.join(compiledDir, rel)] as const);
  const kept = globbed(pattern, packageDir).filter(rel => !rel.endsWith('.ts')).map(rel => [rel, path.join(packageDir, rel)] as const);
  const matched = new Map([...kept, ...compiled]);
  if (matched.size === 0) throw new BuildFailure(`packages/cli/package.json files entry ${JSON.stringify(pattern)} matches nothing`);
  return matched;
}

export function packageFiles(patterns: readonly string[], compiledDir: string, packageDir: string = PACKAGE_DIR): Map<string, string> {
  const files = new Map<string, string>();
  for (const pattern of patterns) for (const [rel, source] of matchedFiles(pattern, compiledDir, packageDir)) files.set(rel, source);
  return new Map([...files].sort(([left], [right]) => left.localeCompare(right)));
}

function copyFiles(outDir: string, files: ReadonlyMap<string, string>): void {
  fs.rmSync(outDir, { recursive: true, force: true });
  for (const [rel, source] of files) {
    fs.mkdirSync(path.dirname(`${outDir}/${rel}`), { recursive: true });
    fs.copyFileSync(source, `${outDir}/${rel}`);
  }
}

function writePackage(outDir: string, compiledDir: string): number {
  const manifest = packedFilesOf(fs.readFileSync(`${PACKAGE_DIR}/package.json`, 'utf-8'), 'packages/cli/package.json');
  const files = packageFiles(manifest.files, compiledDir);
  const typescript = [...files.keys()].filter(rel => rel.endsWith('.ts'));
  if (typescript.length > 0) throw new BuildFailure(`the package would ship TypeScript: ${typescript.join(', ')}`);
  copyFiles(outDir, files);
  fs.copyFileSync(`${PACKAGE_DIR}/package.json`, `${outDir}/package.json`);
  for (const bin of manifest.bins) fs.chmodSync(`${outDir}/${bin}`, 0o755);
  return files.size + 1;
}

export function buildPackage(outDir: string = DIST_DIR): number {
  return withCompiledSources(compiledDir => writePackage(outDir, compiledDir));
}

export function main(): number {
  try {
    const count = buildPackage();
    console.log(`built the npm package into ${path.relative(REPO, DIST_DIR)}/ (${count} files)`);
    return 0;
  } catch (error) {
    if (!(error instanceof BuildFailure)) throw error;
    console.error(`build-package: ${error.message}`);
    return 1;
  }
}

if (import.meta.main) process.exitCode = main();

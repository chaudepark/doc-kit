#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
export const PACKAGE_DIR = `${REPO}/packages/cli`;
export const DIST_DIR = `${PACKAGE_DIR}/dist`;
export const BUILD_TSCONFIG = `${REPO}/tsconfig.build.json`;
const TSC = `${REPO}/node_modules/.bin/tsc`;

export class BuildFailure extends Error {}

export function compileTypeScript(outDir) {
  if (!fs.existsSync(TSC)) throw new BuildFailure(`${TSC} is missing: run make deps`);
  const run = spawnSync(TSC, ['-p', BUILD_TSCONFIG, '--outDir', outDir, '--pretty', 'false'], { cwd: REPO, encoding: 'utf-8' });
  if (run.status !== 0) throw new BuildFailure(`tsc -p tsconfig.build.json failed:\n${run.stdout}${run.stderr}`);
}

export function withCompiledSources(use) {
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'dockit-tsc-'));
  try {
    compileTypeScript(staging);
    return use(staging);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

const globbed = (pattern, cwd) => fs.globSync(pattern, { cwd }).filter(rel => fs.statSync(path.join(cwd, rel)).isFile());

export function packageFiles(patterns, compiledDir, packageDir = PACKAGE_DIR) {
  const files = new Map();
  for (const pattern of patterns) {
    const compiled = globbed(pattern, compiledDir).map(rel => [rel, path.join(compiledDir, rel)]);
    const kept = globbed(pattern, packageDir).filter(rel => !rel.endsWith('.ts')).map(rel => [rel, path.join(packageDir, rel)]);
    const matched = new Map([...kept, ...compiled]);
    if (matched.size === 0) throw new BuildFailure(`packages/cli/package.json files entry ${JSON.stringify(pattern)} matches nothing`);
    for (const [rel, source] of matched) files.set(rel, source);
  }
  return new Map([...files].sort(([a], [b]) => a.localeCompare(b)));
}

function writePackage(outDir, compiledDir) {
  const manifest = JSON.parse(fs.readFileSync(`${PACKAGE_DIR}/package.json`, 'utf-8'));
  const files = packageFiles(manifest.files, compiledDir);
  const typescript = [...files.keys()].filter(rel => rel.endsWith('.ts'));
  if (typescript.length) throw new BuildFailure(`the package would ship TypeScript: ${typescript.join(', ')}`);
  fs.rmSync(outDir, { recursive: true, force: true });
  for (const [rel, source] of files) {
    fs.mkdirSync(path.dirname(`${outDir}/${rel}`), { recursive: true });
    fs.copyFileSync(source, `${outDir}/${rel}`);
  }
  fs.copyFileSync(`${PACKAGE_DIR}/package.json`, `${outDir}/package.json`);
  for (const bin of Object.values(manifest.bin)) fs.chmodSync(`${outDir}/${bin}`, 0o755);
  return files.size + 1;
}

export function buildPackage(outDir = DIST_DIR) {
  return withCompiledSources(compiledDir => writePackage(outDir, compiledDir));
}

export function main() {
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

if (import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();

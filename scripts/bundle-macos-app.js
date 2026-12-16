#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as plist from 'plist';
import { parse as parseToml } from 'smol-toml';

const REPO = path.dirname(path.dirname(fs.realpathSync(fileURLToPath(import.meta.url))));
const SRC_TAURI = path.join(REPO, 'apps', 'desktop', 'src-tauri');
const BIN = path.join(REPO, 'target', 'release', 'doc-kit-studio');
const BUILD_HINT = 'cargo build --release -p doc-kit-studio --features tauri/custom-protocol';
const MB = 1024 * 1024;

export class ScriptExit extends Error {
  constructor(message, code = 1) {
    super(message);
    this.code = code;
  }
}

export function runCli(main) {
  try {
    return main();
  } catch (error) {
    if (!(error instanceof ScriptExit)) throw error;
    console.error(error.message);
    return error.code;
  }
}

export const formatMb = bytes => (bytes / MB).toFixed(2);

export function readWorkspaceVersion(cargoToml = path.join(REPO, 'Cargo.toml')) {
  const version = parseToml(fs.readFileSync(cargoToml, 'utf-8')).workspace?.package?.version;
  if (typeof version !== 'string') throw new Error(`missing [workspace.package].version in ${cargoToml}`);
  return version;
}

export const readTauriConfig = (confPath = path.join(SRC_TAURI, 'tauri.conf.json')) => JSON.parse(fs.readFileSync(confPath, 'utf-8'));

export function buildInfoPlist(basePlist, tauriConf, version) {
  const productName = tauriConf.productName;
  return {
    ...basePlist,
    CFBundleName: productName,
    CFBundleDisplayName: productName,
    CFBundleIdentifier: tauriConf.identifier,
    CFBundleVersion: version,
    CFBundleShortVersionString: version,
    CFBundlePackageType: 'APPL',
    CFBundleExecutable: 'doc-kit-studio',
    CFBundleIconFile: 'icon.icns',
    LSMinimumSystemVersion: tauriConf.bundle?.macOS?.minimumSystemVersion || '10.15',
    NSHighResolutionCapable: true,
  };
}

export function resolvePath(target) {
  const absolute = path.resolve(target);
  if (fs.existsSync(absolute)) return fs.realpathSync.native(absolute);
  const parent = path.dirname(absolute);
  return parent === absolute ? absolute : path.join(resolvePath(parent), path.basename(absolute));
}

export function verifyNoHostPathEmbedded(binPath, repoRoot = REPO) {
  const resolved = resolvePath(repoRoot);
  if (fs.readFileSync(binPath).includes(Buffer.from(resolved, 'utf-8'))) {
    throw new ScriptExit(`error: ${binPath} embeds host checkout path (${resolved}). Rebuild with: ${BUILD_HINT}`);
  }
}

export const serializePlist = value => `${plist.build(value, { indent: '\t' })}\n`;

const copyPreservingTimes = (src, dst) => fs.cpSync(src, dst, { preserveTimestamps: true });

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Command '${[command, ...args].join(' ')}' returned non-zero exit status ${result.status}.`);
}

const fileBytes = dir =>
  fs
    .readdirSync(dir, { recursive: true })
    .map(rel => fs.statSync(path.join(dir, rel), { throwIfNoEntry: false }))
    .filter(stat => stat?.isFile())
    .reduce((sum, stat) => sum + stat.size, 0);

export function main() {
  if (!fs.existsSync(BIN)) throw new ScriptExit(`missing release binary: ${BIN} (run: ${BUILD_HINT})`);
  verifyNoHostPathEmbedded(BIN);

  const tauriConf = readTauriConfig();
  const version = readWorkspaceVersion();
  const app = path.join(REPO, 'target', 'release', 'bundle', 'macos', `${tauriConf.productName}.app`);
  const contents = path.join(app, 'Contents');
  fs.mkdirSync(path.join(contents, 'MacOS'), { recursive: true });
  fs.mkdirSync(path.join(contents, 'Resources'), { recursive: true });

  const dstBin = path.join(contents, 'MacOS', 'doc-kit-studio');
  copyPreservingTimes(BIN, dstBin);
  fs.chmodSync(dstBin, 0o755);
  copyPreservingTimes(path.join(SRC_TAURI, 'icons', 'icon.icns'), path.join(contents, 'Resources', 'icon.icns'));

  const basePlist = plist.parse(fs.readFileSync(path.join(SRC_TAURI, 'Info.plist'), 'utf-8'));
  const infoPath = path.join(contents, 'Info.plist');
  fs.writeFileSync(infoPath, serializePlist(buildInfoPlist(basePlist, tauriConf, version)), 'utf-8');

  run('plutil', ['-lint', infoPath]);
  run('codesign', ['--force', '--deep', '--sign', '-', app]);
  run('codesign', ['--verify', '--deep', '--strict', app]);

  console.log(`built ${app} (${formatMb(fileBytes(app))} MB) — verified custom-protocol binary + Info.plist + ad-hoc signature`);
  return 0;
}

if (import.meta.main) process.exitCode = runCli(main);

#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as plist from 'plist';
import { parse as parseToml } from 'smol-toml';
import { workspaceVersionOf } from './schemas/cargo.ts';
import { type PlistDictionary, type TauriConfig, plistDictionaryOf, tauriConfigOf } from './schemas/desktop.ts';

const REPO = path.dirname(path.dirname(fs.realpathSync(fileURLToPath(import.meta.url))));
const SRC_TAURI = path.join(REPO, 'apps', 'desktop', 'src-tauri');
const BIN = path.join(REPO, 'target', 'release', 'doc-kit-studio');
const BUILD_HINT = 'cargo build --release -p doc-kit-studio --features tauri/custom-protocol';
const MEGABYTE = 1024 * 1024;

export class ScriptExit extends Error {
  readonly code: number;

  constructor(message: string, code = 1) {
    super(message);
    this.code = code;
  }
}

export function runCli(main: () => number): number {
  try {
    return main();
  } catch (error) {
    if (!(error instanceof ScriptExit)) throw error;
    console.error(error.message);
    return error.code;
  }
}

export const formatMb = (bytes: number): string => (bytes / MEGABYTE).toFixed(2);

export function readWorkspaceVersion(cargoToml: string = path.join(REPO, 'Cargo.toml')): string {
  const version = workspaceVersionOf(parseToml(fs.readFileSync(cargoToml, 'utf-8')));
  if (version === undefined) throw new Error(`missing [workspace.package].version in ${cargoToml}`);
  return version;
}

export const readTauriConfig = (confPath: string = path.join(SRC_TAURI, 'tauri.conf.json')): TauriConfig => tauriConfigOf(fs.readFileSync(confPath, 'utf-8'), confPath);

export function buildAppPlist(basePlist: PlistDictionary, tauriConf: TauriConfig, version: string): PlistDictionary {
  return {
    ...basePlist,
    CFBundleName: tauriConf.productName,
    CFBundleDisplayName: tauriConf.productName,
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

export function resolvePath(target: string): string {
  const absolute = path.resolve(target);
  if (fs.existsSync(absolute)) return fs.realpathSync.native(absolute);
  const parent = path.dirname(absolute);
  return parent === absolute ? absolute : path.join(resolvePath(parent), path.basename(absolute));
}

export function verifyNoHostPathEmbedded(binPath: string, repoRoot: string = REPO): void {
  const resolved = resolvePath(repoRoot);
  if (fs.readFileSync(binPath).includes(Buffer.from(resolved, 'utf-8'))) {
    throw new ScriptExit(`error: ${binPath} embeds host checkout path (${resolved}). Rebuild with: ${BUILD_HINT}`);
  }
}

export const serializePlist = (value: PlistDictionary): string => `${plist.build(value, { indent: '\t' })}\n`;

const readPlistDictionary = (file: string): PlistDictionary => plistDictionaryOf(plist.parse(fs.readFileSync(file, 'utf-8')));

const copyPreservingTimes = (source: string, destination: string): void => fs.cpSync(source, destination, { preserveTimestamps: true });

function run(command: string, commandArguments: readonly string[]): void {
  const result = spawnSync(command, commandArguments, { stdio: 'inherit' });
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0) throw new Error(`Command '${[command, ...commandArguments].join(' ')}' returned non-zero exit status ${result.status}.`);
}

const fileBytes = (dir: string): number =>
  fs
    .readdirSync(dir, { recursive: true, encoding: 'utf-8' })
    .map(rel => fs.statSync(path.join(dir, rel), { throwIfNoEntry: false }))
    .reduce((sum, stat) => sum + (stat?.isFile() ? stat.size : 0), 0);

function copyBinaryAndIcon(contents: string): void {
  fs.mkdirSync(path.join(contents, 'MacOS'), { recursive: true });
  fs.mkdirSync(path.join(contents, 'Resources'), { recursive: true });
  const bundledBin = path.join(contents, 'MacOS', 'doc-kit-studio');
  copyPreservingTimes(BIN, bundledBin);
  fs.chmodSync(bundledBin, 0o755);
  copyPreservingTimes(path.join(SRC_TAURI, 'icons', 'icon.icns'), path.join(contents, 'Resources', 'icon.icns'));
}

function signApp(app: string, propertyListPath: string): void {
  run('plutil', ['-lint', propertyListPath]);
  run('codesign', ['--force', '--deep', '--sign', '-', app]);
  run('codesign', ['--verify', '--deep', '--strict', app]);
}

function writeAppPlist(contents: string, tauriConf: TauriConfig): string {
  const propertyListPath = path.join(contents, 'Info.plist');
  const propertyList = buildAppPlist(readPlistDictionary(path.join(SRC_TAURI, 'Info.plist')), tauriConf, readWorkspaceVersion());
  fs.writeFileSync(propertyListPath, serializePlist(propertyList), 'utf-8');
  return propertyListPath;
}

export function main(): number {
  if (!fs.existsSync(BIN)) throw new ScriptExit(`missing release binary: ${BIN} (run: ${BUILD_HINT})`);
  verifyNoHostPathEmbedded(BIN);
  const tauriConf = readTauriConfig();
  const app = path.join(REPO, 'target', 'release', 'bundle', 'macos', `${tauriConf.productName}.app`);
  const contents = path.join(app, 'Contents');
  copyBinaryAndIcon(contents);
  signApp(app, writeAppPlist(contents, tauriConf));
  console.log(`built ${app} (${formatMb(fileBytes(app))} MB) — verified custom-protocol binary + Info.plist + ad-hoc signature`);
  return 0;
}

if (import.meta.main) process.exitCode = runCli(main);

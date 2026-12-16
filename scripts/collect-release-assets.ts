#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as plist from 'plist';
import { ScriptExit, formatMb, resolvePath, runCli } from './bundle-macos-app.ts';
import { type CollectOptions, collectCommandLine, plistDictionaryOf } from './schemas/desktop.ts';

const REPO = path.dirname(path.dirname(fs.realpathSync(fileURLToPath(import.meta.url))));
const PROG = 'collect-release-assets.ts';

const BUNDLE_FOLDERS_AND_EXTENSIONS: ReadonlyMap<string, readonly [string, string]> = new Map([
  ['dmg', ['dmg', '.dmg']],
  ['nsis', ['nsis', '.exe']],
  ['deb', ['deb', '.deb']],
  ['rpm', ['rpm', '.rpm']],
]);

const USAGE = `usage: ${PROG} [-h] --bundles BUNDLES [--rust-target RUST_TARGET] --runner-os RUNNER_OS [--out-dir OUT_DIR] [--workspace-root WORKSPACE_ROOT]`;
const HELP = `${USAGE}

Collect and verify Tauri v2 desktop release bundles.

options:
  -h, --help            show this help message and exit
  --bundles BUNDLES     Comma-separated bundle targets (e.g. dmg, nsis, deb,rpm)
  --rust-target RUST_TARGET
                        Optional Cargo target triple (e.g. aarch64-apple-darwin)
  --runner-os RUNNER_OS
                        CI runner OS (macOS, Windows, Linux)
  --out-dir OUT_DIR     Output directory for collected bundles
  --workspace-root WORKSPACE_ROOT
                        Workspace root directory`;

const isFile = (file: string): boolean => fs.statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
const isDir = (dir: string): boolean => fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() ?? false;
const listDir = (dir: string): string[] => (isDir(dir) ? fs.readdirSync(dir) : []);
const byString = (left: string, right: string): number => (left < right ? -1 : Number(left > right));

export function sanitizeAssetName(name: string): string {
  const sanitized = name
    .trim()
    .replace(/\s+/g, '-')
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!sanitized) throw new Error(`invalid asset filename: ${JSON.stringify(name)}`);
  return sanitized;
}

export function verifyNoHostPathEmbedded(binPath: string, workspaceRoot: string): void {
  const resolved = resolvePath(workspaceRoot);
  const raw = fs.readFileSync(binPath);
  for (const needle of new Set([resolved, resolved.split(path.sep).join('/')])) {
    if (needle && raw.includes(Buffer.from(needle, 'utf-8'))) throw new ScriptExit(`error: release binary ${binPath} embeds workspace path (${needle})`);
  }
}

function bundleArtifacts(bundleRoot: string, bundleType: string): string[] {
  const folderAndExtension = BUNDLE_FOLDERS_AND_EXTENSIONS.get(bundleType);
  if (folderAndExtension === undefined) throw new ScriptExit(`unsupported bundle type: ${JSON.stringify(bundleType)}`);
  const [folder, extension] = folderAndExtension;
  const dir = path.join(bundleRoot, folder);
  const found = listDir(dir)
    .filter(name => name.endsWith(extension))
    .sort(byString)
    .map(name => path.join(dir, name));
  if (found.length === 0) throw new ScriptExit(`expected at least one *${extension} under ${dir}`);
  return found;
}

function copyWithSanitizedUniqueName(source: string, outDir: string, seenSanitizedNames: Set<string>): string {
  const cleanName = sanitizeAssetName(path.basename(source));
  if (seenSanitizedNames.has(cleanName)) throw new ScriptExit(`duplicate sanitized asset filename: ${cleanName}`);
  seenSanitizedNames.add(cleanName);
  const destination = path.join(outDir, cleanName);
  fs.cpSync(source, destination, { preserveTimestamps: true });
  console.log(`collected ${cleanName} (from ${path.basename(source)}, ${formatMb(fs.statSync(destination).size)} MB)`);
  return destination;
}

export function collectBundles(bundleRoot: string, bundles: readonly string[], outDir: string): string[] {
  if (!isDir(bundleRoot)) throw new ScriptExit(`missing bundle directory: ${bundleRoot}`);
  fs.mkdirSync(outDir, { recursive: true });
  const seenSanitizedNames = new Set<string>();
  return bundles.flatMap(bundleType => bundleArtifacts(bundleRoot, bundleType).map(source => copyWithSanitizedUniqueName(source, outDir, seenSanitizedNames)));
}

function captured(command: string, commandArguments: readonly string[]): string {
  const result = spawnSync(command, commandArguments, { encoding: 'utf-8', stdio: ['inherit', 'pipe', 'pipe'] });
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0) throw new Error(`\`${[command, ...commandArguments].join(' ')}\` exited with status ${result.status}\n${result.stderr}`);
  return result.stdout.replace(/\r\n?/g, '\n').trim();
}

function logMacosAppPlist(macosDir: string): void {
  const [first] = listDir(macosDir)
    .filter(name => name.endsWith('.app'))
    .sort(byString)
    .map(name => path.join(macosDir, name, 'Contents', 'Info.plist'))
    .filter(file => fs.existsSync(file));
  if (first === undefined) {
    console.log(`note: no .app directory kept under ${macosDir}; skipping Info.plist readout`);
    return;
  }
  const bundled = plistDictionaryOf(plist.parse(fs.readFileSync(first, 'utf-8')));
  console.log(`macOS Info.plist: CFBundleShortVersionString=${bundled['CFBundleShortVersionString'] ?? '(missing)'} CFBundleVersion=${bundled['CFBundleVersion'] ?? '(missing)'}`);
}

function logWindowsExeVersion(exe: string): void {
  if (!isFile(exe)) throw new ScriptExit(`missing Windows release binary: ${exe}`);
  const command = `(Get-Item "${exe}").VersionInfo | Select-Object FileVersion,ProductVersion | Format-List`;
  console.log(`Windows exe version metadata:\n${captured('powershell', ['-NoProfile', '-Command', command])}`);
}

function logLinuxDebMetadata(debs: readonly string[]): void {
  const [first] = debs;
  if (first === undefined) return;
  console.log(`Linux .deb metadata:\n${captured('dpkg-deb', ['-f', first, 'Package', 'Version'])}`);
}

export interface BuiltRelease {
  readonly baseTarget: string;
  readonly bundleRoot: string;
  readonly collected: readonly string[];
}

const VERSION_LOGGERS: ReadonlyMap<string, (built: BuiltRelease) => void> = new Map([
  ['macOS', built => logMacosAppPlist(path.join(built.bundleRoot, 'macos'))],
  ['Windows', built => logWindowsExeVersion(path.join(built.baseTarget, 'doc-kit-studio.exe'))],
  ['Linux', built => logLinuxDebMetadata(built.collected.filter(file => path.extname(file) === '.deb'))],
]);

export function logVersionMetadata(runnerOs: string, built: BuiltRelease): void {
  VERSION_LOGGERS.get(runnerOs)?.(built);
}

function releaseTarget(workspace: string, rustTarget: string): string {
  const trimmed = rustTarget.trim();
  return trimmed ? path.join(workspace, 'target', trimmed, 'release') : path.join(workspace, 'target', 'release');
}

function collect(options: CollectOptions): number {
  const workspace = resolvePath(options.workspaceRoot);
  const bundles = options.bundles
    .split(',')
    .map(bundle => bundle.trim())
    .filter(Boolean);
  const baseTarget = releaseTarget(workspace, options.rustTarget);
  const bundleRoot = path.join(baseTarget, 'bundle');
  const binPath = path.join(baseTarget, options.runnerOs === 'Windows' ? 'doc-kit-studio.exe' : 'doc-kit-studio');
  if (!isFile(binPath)) throw new ScriptExit(`missing release binary: ${binPath}`);
  verifyNoHostPathEmbedded(binPath, workspace);
  const collected = collectBundles(bundleRoot, bundles, options.outDir);
  logVersionMetadata(options.runnerOs, { baseTarget, bundleRoot, collected });
  return 0;
}

export function main(): number {
  const commandLine = collectCommandLine(REPO);
  if (commandLine.kind === 'usage') throw new ScriptExit(`${USAGE}\n${PROG}: error: ${commandLine.message}`, 2);
  if (commandLine.kind === 'help') {
    console.log(HELP);
    return 0;
  }
  return collect(commandLine.options);
}

if (import.meta.main) process.exitCode = runCli(main);

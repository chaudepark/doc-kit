#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { ScriptExit, formatMb, parsePlist, resolvePath, runCli } from './bundle-macos-app.js';

const REPO = path.dirname(path.dirname(fs.realpathSync(fileURLToPath(import.meta.url))));
const PROG = 'collect-release-assets.js';

const BUNDLE_EXT_MAP = {
  dmg: ['dmg', '.dmg'],
  nsis: ['nsis', '.exe'],
  deb: ['deb', '.deb'],
  rpm: ['rpm', '.rpm'],
};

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

const pyRepr = text => {
  const escaped = text.replaceAll('\\', '\\\\');
  if (text.includes("'") && !text.includes('"')) return `"${escaped}"`;
  return `'${escaped.replaceAll("'", "\\'")}'`;
};

const isFile = file => fs.statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
const isDir = dir => fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() ?? false;
const listDir = dir => (isDir(dir) ? fs.readdirSync(dir) : []);
const byString = (a, b) => (a < b ? -1 : Number(a > b));

export function sanitizeAssetName(name) {
  const sanitized = name
    .trim()
    .replace(/\s+/g, '-')
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!sanitized) throw new Error(`invalid asset filename: ${pyRepr(name)}`);
  return sanitized;
}

export function verifyNoHostPathEmbedded(binPath, workspaceRoot) {
  const resolved = resolvePath(workspaceRoot);
  const raw = fs.readFileSync(binPath);
  for (const needle of new Set([resolved, resolved.split(path.sep).join('/')])) {
    if (needle && raw.includes(Buffer.from(needle, 'utf-8'))) {
      throw new ScriptExit(`error: release binary ${binPath} embeds workspace path (${needle})`);
    }
  }
}

function bundleArtifacts(bundleRoot, bundleType) {
  if (!Object.hasOwn(BUNDLE_EXT_MAP, bundleType)) throw new ScriptExit(`unsupported bundle type: ${pyRepr(bundleType)}`);
  const [subdir, ext] = BUNDLE_EXT_MAP[bundleType];
  const dir = path.join(bundleRoot, subdir);
  const found = listDir(dir)
    .filter(name => name.endsWith(ext))
    .sort(byString)
    .map(name => path.join(dir, name));
  if (!found.length) throw new ScriptExit(`expected at least one *${ext} under ${dir}`);
  return found;
}

function copyWithSanitizedUniqueName(src, outDir, seenSanitizedNames) {
  const cleanName = sanitizeAssetName(path.basename(src));
  if (seenSanitizedNames.has(cleanName)) throw new ScriptExit(`duplicate sanitized asset filename: ${cleanName}`);
  seenSanitizedNames.add(cleanName);
  const dst = path.join(outDir, cleanName);
  fs.cpSync(src, dst, { preserveTimestamps: true });
  console.log(`collected ${cleanName} (from ${path.basename(src)}, ${formatMb(fs.statSync(dst).size)} MB)`);
  return dst;
}

export function collectBundles(bundleRoot, bundles, outDir) {
  if (!isDir(bundleRoot)) throw new ScriptExit(`missing bundle directory: ${bundleRoot}`);
  fs.mkdirSync(outDir, { recursive: true });
  const seenSanitizedNames = new Set();
  return bundles.flatMap(bundleType => bundleArtifacts(bundleRoot, bundleType).map(src => copyWithSanitizedUniqueName(src, outDir, seenSanitizedNames)));
}

function captured(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf-8', stdio: ['inherit', 'pipe', 'pipe'] });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Command '${[command, ...args].join(' ')}' returned non-zero exit status ${result.status}.\n${result.stderr}`);
  return result.stdout.replace(/\r\n?/g, '\n').trim();
}

const pyStr = value => (value === undefined || value === null ? 'None' : String(value));

function logMacosInfoPlist(macosDir) {
  const plists = listDir(macosDir)
    .filter(name => name.endsWith('.app'))
    .sort(byString)
    .map(name => path.join(macosDir, name, 'Contents', 'Info.plist'))
    .filter(file => fs.existsSync(file));
  if (!plists.length) {
    console.log(`note: no .app directory kept under ${macosDir}; skipping Info.plist readout`);
    return;
  }
  const info = parsePlist(fs.readFileSync(plists[0], 'utf-8'));
  console.log(`macOS Info.plist: CFBundleShortVersionString=${pyStr(info.CFBundleShortVersionString)} CFBundleVersion=${pyStr(info.CFBundleVersion)}`);
}

function logWindowsExeVersion(exe) {
  if (!isFile(exe)) throw new ScriptExit(`missing Windows release binary: ${exe}`);
  const cmd = `(Get-Item "${exe}").VersionInfo | Select-Object FileVersion,ProductVersion | Format-List`;
  console.log(`Windows exe version metadata:\n${captured('powershell', ['-NoProfile', '-Command', cmd])}`);
}

function logLinuxDebMetadata(debs) {
  if (!debs.length) return;
  console.log(`Linux .deb metadata:\n${captured('dpkg-deb', ['-f', debs[0], 'Package', 'Version'])}`);
}

const VERSION_LOGGERS = {
  macOS: (baseTarget, bundleRoot) => logMacosInfoPlist(path.join(bundleRoot, 'macos')),
  Windows: baseTarget => logWindowsExeVersion(path.join(baseTarget, 'doc-kit-studio.exe')),
  Linux: (baseTarget, bundleRoot, collected) => logLinuxDebMetadata(collected.filter(file => path.extname(file) === '.deb')),
};

export function logVersionMetadata(runnerOs, baseTarget, bundleRoot, collected) {
  if (Object.hasOwn(VERSION_LOGGERS, runnerOs)) VERSION_LOGGERS[runnerOs](baseTarget, bundleRoot, collected);
}

function parseCli(argv) {
  const options = {
    help: { type: 'boolean', short: 'h' },
    bundles: { type: 'string' },
    'rust-target': { type: 'string', default: '' },
    'runner-os': { type: 'string' },
    'out-dir': { type: 'string', default: 'release-assets' },
    'workspace-root': { type: 'string', default: REPO },
  };
  try {
    return parseArgs({ args: argv, options, strict: true, allowPositionals: false }).values;
  } catch (error) {
    throw new ScriptExit(`${USAGE}\n${PROG}: error: ${error.message}`, 2);
  }
}

export function main(argv = process.argv.slice(2)) {
  const args = parseCli(argv);
  if (args.help) {
    console.log(HELP);
    return 0;
  }
  const missing = ['bundles', 'runner-os'].filter(name => args[name] === undefined).map(name => `--${name}`);
  if (missing.length) throw new ScriptExit(`${USAGE}\n${PROG}: error: the following arguments are required: ${missing.join(', ')}`, 2);

  const workspace = resolvePath(args['workspace-root']);
  const rustTarget = args['rust-target'].trim();
  const bundles = args.bundles
    .split(',')
    .map(b => b.trim())
    .filter(Boolean);
  const baseTarget = rustTarget ? path.join(workspace, 'target', rustTarget, 'release') : path.join(workspace, 'target', 'release');
  const bundleRoot = path.join(baseTarget, 'bundle');

  const binPath = path.join(baseTarget, args['runner-os'] === 'Windows' ? 'doc-kit-studio.exe' : 'doc-kit-studio');
  if (!isFile(binPath)) throw new ScriptExit(`missing release binary: ${binPath}`);
  verifyNoHostPathEmbedded(binPath, workspace);

  const collected = collectBundles(bundleRoot, bundles, args['out-dir']);
  logVersionMetadata(args['runner-os'], baseTarget, bundleRoot, collected);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = runCli(main);

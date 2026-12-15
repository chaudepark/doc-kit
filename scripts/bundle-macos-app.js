#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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

export function formatMb(bytes) {
  const scaled = bytes * 100;
  const floor = Math.floor(scaled / MB);
  const twice = 2 * (scaled - floor * MB);
  const hundredths = twice > MB || (twice === MB && floor % 2 === 1) ? floor + 1 : floor;
  return `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')}`;
}

export function readWorkspaceVersion(cargoToml = path.join(REPO, 'Cargo.toml')) {
  let inWorkspacePackage = false;
  for (const line of fs.readFileSync(cargoToml, 'utf-8').split(/\r?\n/)) {
    const st = line.trim();
    if (st.startsWith('[')) inWorkspacePackage = st === '[workspace.package]';
    const m = inWorkspacePackage ? /^version\s*=\s*"([^"]+)"/.exec(st) : null;
    if (m) return m[1];
  }
  throw new Error(`missing [workspace.package].version in ${cargoToml}`);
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

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const entity = name => ENTITIES[name] ?? String.fromCodePoint(name[1] === 'x' ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1)));
const unescapeXml = text => text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (_, name) => entity(name));
const escapeXml = text => text.replace(/\r\n?/g, '\n').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const SKIP = /(?:\s+|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>)*/y;
const TAG = /<(\/?)([A-Za-z]+)(?:\s[^>]*?)?(\/?)>/y;
const EMPTY = { string: () => '', key: () => '', dict: () => ({}), array: () => [], true: () => true, false: () => false };
const READERS = {
  dict: reader => reader.dict(),
  array: reader => reader.array(),
  string: reader => reader.text('string'),
  integer: reader => Number.parseInt(reader.text('integer'), 10),
  real: reader => Number.parseFloat(reader.text('real')),
};
const unsupported = tag => new Error(`unsupported plist element <${tag.close ? '/' : ''}${tag.name}${tag.empty ? '/' : ''}>`);

class PlistReader {
  constructor(xml) {
    this.xml = xml;
    this.pos = 0;
  }

  tag() {
    SKIP.lastIndex = this.pos;
    SKIP.exec(this.xml);
    TAG.lastIndex = SKIP.lastIndex;
    const m = TAG.exec(this.xml);
    if (!m) throw new Error(`malformed plist at offset ${SKIP.lastIndex}`);
    this.pos = TAG.lastIndex;
    return { close: m[1] === '/', name: m[2], empty: m[3] === '/' };
  }

  text(name) {
    const end = this.xml.indexOf(`</${name}>`, this.pos);
    if (end < 0) throw new Error(`unclosed plist element <${name}>`);
    const raw = this.xml.slice(this.pos, end);
    this.pos = end + name.length + 3;
    return unescapeXml(raw);
  }

  value(tag = this.tag()) {
    const table = tag.empty ? EMPTY : READERS;
    if (tag.close || !Object.hasOwn(table, tag.name)) throw unsupported(tag);
    return table[tag.name](this);
  }

  key(tag) {
    if (tag.name !== 'key') throw new Error(`expected <key> in plist dict, found <${tag.name}>`);
    return tag.empty ? '' : this.text('key');
  }

  dict() {
    const out = {};
    for (let tag = this.tag(); !tag.close; tag = this.tag()) out[this.key(tag)] = this.value();
    return out;
  }

  array() {
    const out = [];
    for (let tag = this.tag(); !tag.close; tag = this.tag()) out.push(this.value(tag));
    return out;
  }
}

export function parsePlist(xml) {
  const reader = new PlistReader(xml);
  const root = reader.tag();
  if (root.name !== 'plist') throw new Error(`expected <plist>, found <${root.name}>`);
  const value = reader.value();
  reader.tag();
  return value;
}

const plistKind = value => (Array.isArray(value) ? 'array' : typeof value);
const container = (pad, name, inner) => (inner.length ? [`${pad}<${name}>`, ...inner, `${pad}</${name}>`] : [`${pad}<${name}/>`]);
const WRITERS = {
  string: (value, pad) => [`${pad}<string>${escapeXml(value)}</string>`],
  boolean: (value, pad) => [`${pad}<${value}/>`],
  number: (value, pad) => [Number.isInteger(value) ? `${pad}<integer>${value}</integer>` : `${pad}<real>${value}</real>`],
  array: (value, pad, depth) => container(pad, 'array', value.flatMap(item => plistLines(item, depth + 1))),
  object: (value, pad, depth) =>
    container(
      pad,
      'dict',
      Object.entries(value).flatMap(([key, item]) => [`${pad}\t<key>${escapeXml(key)}</key>`, ...plistLines(item, depth + 1)]),
    ),
};

function plistLines(value, depth) {
  const writer = value === null ? undefined : WRITERS[plistKind(value)];
  if (!writer) throw new TypeError(`unsupported plist value: ${value}`);
  return writer(value, '\t'.repeat(depth), depth);
}

export const serializePlist = value =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    ...plistLines(value, 0),
    '</plist>',
    '',
  ].join('\n');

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

  const basePlist = parsePlist(fs.readFileSync(path.join(SRC_TAURI, 'Info.plist'), 'utf-8'));
  const infoPath = path.join(contents, 'Info.plist');
  fs.writeFileSync(infoPath, serializePlist(buildInfoPlist(basePlist, tauriConf, version)), 'utf-8');

  run('plutil', ['-lint', infoPath]);
  run('codesign', ['--force', '--deep', '--sign', '-', app]);
  run('codesign', ['--verify', '--deep', '--strict', app]);

  console.log(`built ${app} (${formatMb(fileBytes(app))} MB) — verified custom-protocol binary + Info.plist + ad-hoc signature`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = runCli(main);

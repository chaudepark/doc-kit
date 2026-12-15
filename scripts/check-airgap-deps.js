#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const SHIPPING_TARGETS = ['aarch64-apple-darwin', 'x86_64-apple-darwin', 'x86_64-unknown-linux-gnu', 'x86_64-pc-windows-msvc'];

export const BANNED_CRATES = new Set([
  'socket2',
  'mio',
  'rustls',
  'native-tls',
  'openssl',
  'openssl-sys',
  'schannel',
  'h2',
  'httparse',
  'curl',
  'curl-sys',
  'hyper',
  'reqwest',
  'ureq',
  'tauri-plugin-http',
  'tauri-plugin-updater',
  'tauri-plugin-shell',
]);

const forbiddenIn = parts => {
  const crate = parts[0];
  if (BANNED_CRATES.has(crate)) return crate;
  if (crate === 'tokio' && parts.length >= 3 && parts.at(-1).split(',').includes('net')) return 'tokio[net]';
  return null;
};

export function findForbiddenDeps(treeOutput, target) {
  const hits = new Set();
  for (const line of treeOutput.split(/\r\n|[\n\r\v\f]/)) {
    const hit = forbiddenIn(line.trim().split(/\s+/));
    if (hit) hits.add(`${target}:${hit}`);
  }
  return [...hits].sort();
}

export const cargoTree = target =>
  execFileSync(
    'cargo',
    ['tree', '-p', 'doc-kit-studio', '-e', 'normal,build', '--target', target, '-f', '{p} {f}', '--prefix', 'none'],
    { encoding: 'utf-8', maxBuffer: 256 * 1024 * 1024, stdio: ['inherit', 'pipe', 'inherit'] },
  );

export function checkAllTargets(tree = cargoTree) {
  return [...new Set(SHIPPING_TARGETS.flatMap(target => findForbiddenDeps(tree(target), target)))].sort();
}

export function main(tree = cargoTree) {
  const violations = checkAllTargets(tree);
  if (!violations.length) return 0;
  const listed = violations.map(v => `'${v}'`).join(', ');
  console.error(`error: forbidden network/TLS crate or tokio/net feature in desktop dependency tree: [${listed}]`);
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();

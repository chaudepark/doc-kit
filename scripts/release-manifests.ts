import fs from 'node:fs';
import path from 'node:path';
import { parse as parseTomlDocument, patch as patchToml } from '@decimalturn/toml-patch';
import { parse as parseToml } from 'smol-toml';
import { messageOf } from './failures.ts';
import { lockedPackagesOf, withWorkspaceVersionOf, workspaceVersionOf } from './schemas/cargo.ts';
import { isJsonRecord, parseJson } from './schemas/json.ts';
import { ReleaseError } from './release-version.ts';

export const VERSIONED_MANIFESTS: readonly string[] = ['.claude-plugin/plugin.json', '.cursor-plugin/plugin.json', 'gemini-extension.json', 'packages/cli/package.json'];
export const RELEASE_FILES: readonly string[] = ['Cargo.toml', 'Cargo.lock', ...VERSIONED_MANIFESTS, 'CHANGELOG.md'];
const LOCKED_CRATES = new Set(['dockit-core', 'doc-kit-studio']);

function parsedJson(text: string): unknown {
  try {
    return parseJson(text);
  } catch (error) {
    throw new ReleaseError(messageOf(error));
  }
}

export function workspaceVersion(text: string): string {
  const version = workspaceVersionOf(parseToml(text));
  if (version === undefined) throw new ReleaseError('could not find version key under [workspace.package]');
  return version;
}

export function withWorkspaceVersion(text: string, newVersion: string): string {
  workspaceVersion(text);
  const document: unknown = parseTomlDocument(text);
  return patchToml(text, withWorkspaceVersionOf(document, newVersion));
}

export function updateManifestVersion(text: string, newVersion: string, label: string): string {
  const manifest = parsedJson(text);
  if (!isJsonRecord(manifest) || !Object.hasOwn(manifest, 'version')) throw new ReleaseError(`missing top-level version in ${label}`);
  return `${JSON.stringify({ ...manifest, version: newVersion }, null, 2)}\n`;
}

function manifestVersion(text: string, rel: string): unknown {
  const manifest = parsedJson(text);
  const version = isJsonRecord(manifest) ? manifest['version'] : undefined;
  if (version === undefined) throw new ReleaseError(`${rel} has no version`);
  return version;
}

export function manifestVersions(repo: string): Record<string, unknown> {
  const read = (rel: string): string => fs.readFileSync(path.join(repo, rel), 'utf-8');
  const found = new Map<string, unknown>([['Cargo.toml', workspaceVersion(read('Cargo.toml'))]]);
  for (const rel of VERSIONED_MANIFESTS) found.set(rel, manifestVersion(read(rel), rel));
  for (const { name, version } of lockedPackagesOf(parseToml(read('Cargo.lock')))) {
    if (typeof name === 'string' && LOCKED_CRATES.has(name)) found.set(`Cargo.lock (${name})`, version);
  }
  return Object.fromEntries(found);
}

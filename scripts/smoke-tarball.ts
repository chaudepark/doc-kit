import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { unpackTar } from 'modern-tar';
import { REPO } from './repository.ts';
import { packageManifestOf } from './schemas/package-manifest.ts';

const PACKAGE_NAME = 'doc-kit-studio';
export const TARBALL_HAS = [
  'package/package.json',
  'package/bin/dockit.js',
  'package/assets/kit.css',
  'package/studio/index.html',
  'package/studio/js/manifest.json',
  'package/studio/scripts.min.json',
  'package/assets/enhance.js',
  'package/docs/syntax.en.md',
  'package/docs/syntax.md',
];
export const SHIPPED_COPIES: Readonly<Record<string, string>> = Object.fromEntries(['syntax.en.md', 'syntax.md'].map(name => [`package/docs/${name}`, path.join(REPO, 'docs', name)]));
export const TARBALL_LACKS = ['.py', '/tests/', '/__pycache__/', '.map'];

export async function tarEntries(file: string): Promise<Map<string, Buffer>> {
  const entries = await unpackTar(zlib.gunzipSync(fs.readFileSync(file)), { strict: true });
  return new Map(entries.map(({ header, data: content }) => [header.name.replace(/\/+$/, ''), Buffer.from(content ?? [])]));
}

export const tarballsIn = (dist: string): string[] => fs.readdirSync(dist).filter(name => name.endsWith('.tgz')).sort();

function manifestProblems(text: string | undefined): string[] {
  const manifest = packageManifestOf(text);
  const name = manifest['name'];
  return [
    ...['scripts', 'dependencies'].filter(key => Object.hasOwn(manifest, key)).map(key => `package.json declares ${key}`),
    ...(name === PACKAGE_NAME ? [] : [`package.json names ${JSON.stringify(name)}, not ${PACKAGE_NAME}`]),
  ];
}

export async function tarballProblems(dist: string): Promise<string[]> {
  const [tarball, ...others] = tarballsIn(dist);
  if (tarball === undefined || others.length > 0) return [`expected one npm tarball in ${dist}, found ${JSON.stringify(tarballsIn(dist))}`];
  const entries = await tarEntries(path.join(dist, tarball));
  const names = [...entries.keys()];
  return [
    ...TARBALL_HAS.filter(name => !entries.has(name)).map(name => `tarball lacks ${name}`),
    ...TARBALL_LACKS.filter(part => names.some(name => name.includes(part))).map(part => `tarball ships ${part}`),
    ...names.filter(name => name.endsWith('.ts')).map(name => `tarball ships TypeScript ${name}`),
    ...manifestProblems(entries.get('package/package.json')?.toString('utf-8')),
  ];
}

export async function copyProblems(dist: string, copies: Readonly<Record<string, string>> = SHIPPED_COPIES): Promise<string[]> {
  const entries = await tarEntries(path.join(dist, tarballsIn(dist)[0] ?? ''));
  return Object.entries(copies)
    .filter(([name, source]) => entries.get(name)?.equals(fs.readFileSync(source)) === false)
    .map(([name, source]) => `tarball's ${name} differs from ${source}; run make build`);
}

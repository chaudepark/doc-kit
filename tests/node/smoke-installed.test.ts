import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { packTar } from 'modern-tar';
import { test, vitest } from 'vitest';
import { which } from '../../packages/cli/cli/browser.ts';
import * as smokeInstalled from '../../scripts/smoke-installed.ts';
import * as smokeManagers from '../../scripts/smoke-managers.ts';
import * as smokeTarball from '../../scripts/smoke-tarball.ts';
import { REPO, temporaryDirectory } from './run.ts';

const smoke = { ...smokeInstalled, ...smokeManagers, ...smokeTarball };
const MAKEFILE = fs.readFileSync(`${REPO}/Makefile`, 'utf-8');
const read = (file: string): string => fs.readFileSync(file, 'utf-8');

interface NpmManifest {
  readonly name: string;
  readonly scripts?: Readonly<Record<string, string>>;
}

async function writeAnNpmTarballHolding(file: string, manifest: NpmManifest, names: readonly string[]): Promise<void> {
  const body = (name: string): string => (name === 'package/package.json' ? JSON.stringify(manifest) : '');
  const entries = names.map(name => ({ header: { name, size: Buffer.byteLength(body(name)) }, body: body(name) }));
  fs.writeFileSync(file, zlib.gzipSync(await packTar(entries)));
}

test('dockit pdf and smoke-installed find a program with one which, on PATH split at the platform delimiter', () => {
  const [first, second] = [temporaryDirectory(), temporaryDirectory()];
  fs.writeFileSync(`${first}/tool`, '');
  fs.writeFileSync(`${second}/tool`, '#!/bin/sh\n', { mode: 0o755 });
  fs.mkdirSync(`${second}/folder`, { mode: 0o755 });
  assert.equal(which('tool', [first, second]), `${second}/tool`, 'a file that is not executable is passed over');
  assert.equal(which('folder', [second]), null, 'a folder is no program');
  assert.equal(which(`${second}/tool`, []), `${second}/tool`, 'a path is taken as it is, not looked up');
  vitest.stubEnv('PATH', [first, second].join(path.delimiter));
  assert.equal(which('tool'), `${second}/tool`);
  assert.match(read(`${REPO}/scripts/smoke-process.ts`), /^import \{ which \} from '\.\.\/packages\/cli\/cli\/browser\.ts';$/m, 'smoke-installed looks programs up with the CLI\'s which');
});

function assertThePackAndInstallCommands(): void {
  assert.deepEqual(smoke.packCommand('out', '/bin/npm').slice(0, 3), ['/bin/npm', 'pack', '--ignore-scripts']);
  assert.equal(smoke.packCommand('out', '/bin/npm').at(-1), smoke.BUILT_PACKAGE_DIR, 'npm packs the built package, not the TypeScript sources');
  assert.equal(path.relative(REPO, smoke.BUILT_PACKAGE_DIR), 'packages/cli/dist');
  const install = smoke.installCommand('d.tgz', 'prefix', '/bin/npm');
  for (const option of ['--global', '--offline', '--ignore-scripts']) assert.ok(install.includes(option), option);
  assert.throws(() => smoke.packCommand('out', null), /npm/);
}

async function assertTheTarballProblems(dist: string, tarball: string): Promise<void> {
  await writeAnNpmTarballHolding(tarball, { name: 'doc-kit-studio' }, [...smoke.TARBALL_HAS, 'package/cli/version.py']);
  assert.deepEqual(await smoke.tarballProblems(dist), ['tarball ships .py']);
  await writeAnNpmTarballHolding(tarball, { name: 'doc-kit-studio' }, [...smoke.TARBALL_HAS, 'package/cli/paths.ts']);
  assert.deepEqual(await smoke.tarballProblems(dist), ['tarball ships TypeScript package/cli/paths.ts']);
  await writeAnNpmTarballHolding(tarball, { name: 'dockit', scripts: {} }, smoke.TARBALL_HAS.slice(0, -1));
  assert.deepEqual(await smoke.tarballProblems(dist), [
    `tarball lacks ${smoke.TARBALL_HAS.at(-1) ?? ''}`,
    'package.json declares scripts',
    'package.json names "dockit", not doc-kit-studio',
  ]);
  fs.unlinkSync(tarball);
  assert.match((await smoke.tarballProblems(dist))[0] ?? '', /one npm tarball/);
}

async function assertTheShippedCopies(dist: string, tarball: string): Promise<void> {
  assert.deepEqual(
    Object.fromEntries(Object.entries(smoke.SHIPPED_COPIES).map(([name, source]) => [name, path.relative(REPO, source)])),
    { 'package/docs/syntax.en.md': 'docs/syntax.en.md', 'package/docs/syntax.md': 'docs/syntax.md' },
  );
  assert.ok(Object.keys(smoke.SHIPPED_COPIES).every(name => smoke.TARBALL_HAS.includes(name)));
  for (const prebuilt of ['package/assets/enhance.js', 'package/studio/scripts.min.json']) assert.ok(smoke.TARBALL_HAS.includes(prebuilt), `the smoke test holds the tarball to the prebuilt ${prebuilt}`);
  const source = `${temporaryDirectory()}/guide.md`;
  fs.writeFileSync(source, '# Guide\n');
  await writeAnNpmTarballHolding(tarball, { name: 'doc-kit-studio' }, ['package/docs/guide.md']);
  assert.deepEqual(await smoke.copyProblems(dist, { 'package/docs/guide.md': source }), [
    `tarball's package/docs/guide.md differs from ${source}; run make build`,
  ]);
  fs.writeFileSync(source, '');
  assert.deepEqual(await smoke.copyProblems(dist, { 'package/docs/guide.md': source }), []);
}

test('smoke-installed packs the npm tarball and checks what it ships', async () => {
  assertThePackAndInstallCommands();
  const dist = temporaryDirectory();
  const tarball = `${dist}/doc-kit-studio-1.0.0.tgz`;
  await assertTheTarballProblems(dist, tarball);
  await assertTheShippedCopies(dist, tarball);
  assert.match(MAKEFILE, /^smoke-installed: .*## .+\n\t\$\(NODE\) scripts\/smoke-installed\.ts/m);
  assert.match(MAKEFILE, /^smoke-installed: package ##/m, 'make smoke-installed builds packages/cli/dist first');
  assert.match(MAKEFILE, /^package: \$\(TSC\) ## .+\n\t\$\(NODE\) scripts\/build-package\.ts$/m);
});

const HOME = '/tmp/h';
const TARBALL = '/tmp/d.tgz';

function assertThePnpmAndYarnPlans(): void {
  const pnpm = smoke.installPlan('pnpm', { program: '/bin/pnpm', tarball: TARBALL, home: HOME });
  assert.deepEqual(pnpm.command.slice(0, 3), ['/bin/pnpm', 'add', '--global']);
  assert.ok(pnpm.command.includes('--offline'));
  assert.equal(pnpm.env['PNPM_HOME'], HOME);
  assert.ok(pnpm.binDirs.every(dir => dir === HOME || dir.startsWith(`${HOME}/`)));
  const yarn = smoke.installPlan('yarn', { program: '/bin/yarn', tarball: TARBALL, home: HOME });
  assert.deepEqual(yarn.command.slice(0, 4), ['/bin/yarn', 'global', 'add', '--prefix']);
  for (const option of ['--offline', '--ignore-scripts', '--non-interactive']) assert.ok(yarn.command.includes(option), option);
}

function assertTheInstallPlans(): void {
  assertThePnpmAndYarnPlans();
  const bun = smoke.installPlan('bun', { program: '/bin/bun', tarball: TARBALL, home: HOME });
  assert.deepEqual(bun.command, ['/bin/bun', 'add', '--global', TARBALL]);
  assert.deepEqual([bun.env['BUN_INSTALL'], bun.binDirs], [HOME, [`${HOME}/bin`]]);
  for (const manager of smoke.OTHER_MANAGERS) {
    const plan = smoke.installPlan(manager, { program: `/bin/${manager}`, tarball: TARBALL, home: HOME });
    assert.equal(plan.command.at(-1), TARBALL, "each manager installs the packed tarball, not the registry's");
  }
}

test('smoke-installed also installs the tarball with pnpm, yarn and bun into a throwaway home issue 137', () => {
  assert.deepEqual(smoke.OTHER_MANAGERS, ['pnpm', 'yarn', 'bun']);
  assertTheInstallPlans();
  assert.equal(smoke.skipReason('yarn', '/bin/yarn', '1.22.22'), null);
  assert.match(smoke.skipReason('yarn', '/bin/yarn', '4.19.0') ?? '', /no global install/);
  assert.match(smoke.skipReason('bun', null, '') ?? '', /not on PATH/);
  assert.equal(smoke.skipReason('pnpm', '/bin/pnpm', '12.26.0'), null);
  for (const readme of ['README.md', 'README.ja.md']) {
    const listed = [...read(`${REPO}/${readme}`).matchAll(/`(?<manager>\w+) (?:add -g|global add) doc-kit-studio`/g)].map(found => found.groups?.['manager']);
    assert.deepEqual(listed, smoke.OTHER_MANAGERS, `${readme} lists only the managers make smoke-installed installs with`);
  }
});

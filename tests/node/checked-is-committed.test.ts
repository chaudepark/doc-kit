import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { HOOKS, REPO, type ShellRun, expectRun, expectShell, shell, temporaryDirectory } from './gate-helpers.ts';

const NO_COMMIT_YET = '0'.repeat(40);

async function scratchRepository(): Promise<string> {
  const folder = temporaryDirectory();
  writeFileSync(`${folder}/notes.md`, 'first\n');
  await expectShell(folder, 'git init -q -b main && git add -- notes.md && git commit -q -m "docs: start"', { code: 0 });
  return folder;
}

async function pushFrom(folder: string): Promise<ShellRun> {
  const head = (await shell(folder, 'git rev-parse HEAD')).stdout.trim();
  const update = `refs/heads/main ${head} refs/heads/main ${NO_COMMIT_YET}`;
  return shell(folder, `printf '%s\\n' "${update}" | "${HOOKS}/pre-push" origin "${folder}/remote.git"`);
}

test('pre-commit refuses a file staged in part, since the checks would read what is not committed', async () => {
  const folder = await scratchRepository();
  writeFileSync(`${folder}/notes.md`, 'second\n');
  await expectShell(folder, 'git add -- notes.md', { code: 0 });
  writeFileSync(`${folder}/notes.md`, 'third\n');
  const says = ['staged in part', '\n  - notes.md\n'];
  await expectShell(folder, `"${HOOKS}/pre-commit"`, { code: 1, says });
  await expectShell(folder, 'git add -- notes.md', { code: 0 });
  await expectShell(folder, `node "${REPO}/scripts/hooks/whole-files-staged.ts"`, { code: 0 });
});

test('pre-push refuses to run its checks on a working tree that differs from the commits it pushes', async () => {
  const folder = await scratchRepository();
  await expectShell(folder, 'git init -q --bare remote.git && printf "remote.git/\\n" > .git/info/exclude', { code: 0 });
  writeFileSync(`${folder}/draft.md`, 'not committed\n');
  expectRun(await pushFrom(folder), { code: 1, says: ['not committed', '\n  - draft.md\n'] });
  await expectShell(folder, 'git add -- draft.md && git commit -q -m "docs: draft"', { code: 0 });
  const clean = await pushFrom(folder);
  expectRun(clean, { code: 1, says: ['not signed'], why: 'a clean tree goes on to the signature check' });
});

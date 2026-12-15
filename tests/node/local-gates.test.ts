import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { HOOKS, expectShell, installHook, temporaryDirectory } from './gate-helpers.ts';

const PUSH = 'git push -q origin main';
const SIGNING_REPO =
  'git init -q -b main && git config gpg.format ssh && git config user.signingkey ../signing.pub' +
  " && git config commit.gpgsign true && git add -A && git commit -q -m 'chore: start' && git remote add origin ../remote.git";
const SIDE_MERGE =
  "git checkout -q -b side HEAD~1 && echo y > g.txt && git add g.txt && git commit -q -m 'docs: side'" +
  ' && git checkout -q main && git merge -q --no-ff --no-edit side';

async function pushingRepo(ciExit = 0): Promise<string> {
  const root = temporaryDirectory();
  await expectShell(root, 'git init -q --bare -b main remote.git', { code: 0 });
  const repo = `${root}/work`;
  mkdirSync(repo);
  writeFileSync(`${repo}/Makefile`, `ci:\n\t@echo ran >> ci.log\n\t@exit ${ciExit}\n`, 'utf-8');
  await expectShell(root, "ssh-keygen -q -t ed25519 -N '' -C t -f signing", { code: 0 });
  await expectShell(repo, SIGNING_REPO, { code: 0 });
  await expectShell(repo, "printf 'ci.log\\n' >> .git/info/exclude", { code: 0, why: 'the fake make ci logs here, outside what is pushed' });
  installHook(repo, 'pre-push', `exec "${HOOKS}/pre-push" "$@"`);
  return repo;
}

async function commitEach(repo: string, subjects: readonly string[]): Promise<void> {
  for (const subject of subjects) {
    await expectShell(repo, `echo x >> f.txt && git add f.txt && git commit -q --no-verify -m '${subject}'`, { code: 0 });
  }
}

const ciRanWith = (repo: string): string => readFileSync(`${repo}/ci.log`, 'utf-8');

test('commit msg checks every commit in a range and exempts merges', async () => {
  const repo = await pushingRepo();
  await commitEach(repo, ['feat: one', 'Bad message', 'fix: three']);
  const lint = `"${HOOKS}/commit-msg" --range`;
  await expectShell(repo, `${lint} HEAD~3..HEAD`, { code: 1, says: ['Bad message'] });
  await expectShell(repo, `${lint} HEAD~1..HEAD`, { code: 0 });
  await expectShell(repo, `${lint} HEAD`, { code: 0, why: 'a single revision checks that commit only' });
  await expectShell(repo, `${lint} HEAD~1`, { code: 1 });
  await expectShell(repo, SIDE_MERGE, { code: 0 });
  await expectShell(repo, `${lint} HEAD~1..HEAD`, { code: 0, why: 'the merge commit itself is exempt' });
});

test('pre push checks every pushed message then runs make ci', async () => {
  const repo = await pushingRepo();
  await commitEach(repo, ['Bad message', 'fix: fine']);
  await expectShell(repo, PUSH, { code: 'nonzero', says: ['Bad message'], why: 'a bad message below the tip still stops the push' });
  assert.ok(!existsSync(`${repo}/ci.log`), 'make ci is not run for a push that is refused anyway');
  await expectShell(repo, "git reset -q --soft HEAD~2 && git commit -q --no-verify -m 'feat: squashed'", { code: 0 });
  await expectShell(repo, PUSH, { code: 0 });
  assert.equal(ciRanWith(repo), 'ran\n');
  await commitEach(repo, ['feat: second']);
  await expectShell(repo, PUSH, { code: 0 });
  assert.equal(ciRanWith(repo), 'ran\nran\n', 'only commits the remote lacks are judged');
});

test('pre push refuses unsigned commits', async () => {
  const repo = await pushingRepo();
  const unsigned = "echo x >> f.txt && git add f.txt && git commit -q --no-verify --no-gpg-sign -m 'feat: unsigned'";
  await expectShell(repo, unsigned, { code: 0 });
  await commitEach(repo, ['fix: signed on top']);
  const why = 'an unsigned commit below a signed tip still stops the push';
  await expectShell(repo, PUSH, { code: 'nonzero', says: ['not signed', 'feat: unsigned'], why });
  assert.ok(!existsSync(`${repo}/ci.log`));
  await expectShell(repo, "git rebase -q --exec 'git commit -q --amend --no-edit --no-verify' HEAD~2", { code: 0 });
  await expectShell(repo, PUSH, { code: 0 });
});

test('pre push refuses when make ci fails and deleting a ref runs nothing', async () => {
  const repo = await pushingRepo(1);
  await expectShell(repo, PUSH, { code: 'nonzero', says: ['make ci'] });
  await expectShell(repo, 'git push -q --no-verify origin main HEAD:refs/heads/gone', { code: 0 });
  unlinkSync(`${repo}/ci.log`);
  await expectShell(repo, 'git push -q origin :gone', { code: 0, why: 'a deletion carries no code' });
  assert.ok(!existsSync(`${repo}/ci.log`));
});

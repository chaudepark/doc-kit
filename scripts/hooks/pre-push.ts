import { spawnSync } from 'node:child_process';
import { commitMessageProblems } from './conventional-commit.ts';
import { git, tryGit } from './git.ts';
import { reportPaths, uncommittedPaths } from './working-tree.ts';
import { pushRemote } from './schemas/command-line.ts';
import { parseCommitMessage } from './schemas/commit-message.ts';
import { type RefUpdate, ZERO_OBJECT_NAME, objectNames, parseCommitObject, readRefUpdates } from './schemas/push.ts';

interface Review {
  readonly unsigned: string[];
  readonly problems: string[];
}

function newCommits(remote: string, update: RefUpdate): string[] {
  if (update.remoteSha !== ZERO_OBJECT_NAME) {
    const listed = tryGit(['rev-list', `${update.remoteSha}..${update.localSha}`]);
    if (listed.ok) return objectNames(listed.stdout);
  }
  return objectNames(git(['rev-list', update.localSha, '--not', `--remotes=${remote}`]));
}

const isMergeCommit = (sha: string): boolean => objectNames(git(['rev-list', '--parents', '-1', sha])).length > 2;

function unsignedLabel(sha: string): string[] {
  const commit = parseCommitObject(git(['cat-file', 'commit', sha]));
  return commit.signed ? [] : [`${sha.slice(0, 12)} ${commit.subject}`];
}

function messageProblems(sha: string, remoteRef: string): string[] {
  const message = parseCommitMessage(git(['log', '-1', '--format=%B', sha]));
  return commitMessageProblems(message).map(problem => `${remoteRef} ${sha.slice(0, 12)}: ${problem}`);
}

function review(remote: string, update: RefUpdate): Review {
  const commits = newCommits(remote, update).filter(sha => !isMergeCommit(sha));
  return {
    unsigned: commits.flatMap(unsignedLabel),
    problems: commits.flatMap(sha => messageProblems(sha, update.remoteRef)),
  };
}

const bulleted = (items: readonly string[]): string[] => items.map(item => `  - ${item}`);

function reportUnsigned(unsigned: readonly string[]): number {
  const lines = [
    'pre-push: these commits are not signed:',
    ...bulleted(unsigned),
    'Set up signing once (git config commit.gpgsign true, plus gpg.format ssh and user.signingkey for an SSH key' +
      " registered on GitHub as a signing key), then re-sign: git rebase --exec 'git commit --amend --no-edit' <base>.",
  ];
  process.stderr.write(`${lines.join('\n')}\n`);
  return 1;
}

function reportMessageProblems(problems: readonly string[]): number {
  const lines = ['pre-push: commit messages are not Conventional Commits:', ...bulleted(problems), 'Reword them (git rebase -i), then push again.'];
  process.stderr.write(`${lines.join('\n')}\n`);
  return 1;
}

function runMakeCi(): number {
  process.stderr.write('pre-push: make ci ...\n');
  if (spawnSync('make', ['ci'], { stdio: 'inherit' }).status === 0) return 0;
  process.stderr.write('pre-push: make ci failed; nothing was pushed.\n');
  return 1;
}

function reviewedExitCode(remote: string, updates: readonly RefUpdate[]): number {
  const reviews = updates.map(update => review(remote, update));
  const unsigned = reviews.flatMap(each => each.unsigned);
  const problems = reviews.flatMap(each => each.problems);
  if (unsigned.length > 0) return reportUnsigned(unsigned);
  if (problems.length > 0) return reportMessageProblems(problems);
  return runMakeCi();
}

const UNCOMMITTED_HEADING = 'pre-push: these changes are not committed, so make ci would check a tree that differs from the commits pushed:';

function prePush(): number {
  const remote = pushRemote();
  const updates = readRefUpdates();
  if (updates.length === 0) return 0;
  const uncommitted = uncommittedPaths();
  if (uncommitted.length > 0) return reportPaths(UNCOMMITTED_HEADING, uncommitted, 'Commit them or set them aside, then push again.');
  return reviewedExitCode(remote, updates);
}

process.exitCode = prePush();

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { indexIn, sliceFrom } from './release-helpers.ts';
import { environmentWithoutGit } from './schemas/release-env.ts';
import { releaseWorkflow } from './schemas/release-workflow.ts';

const GIT_ENVIRONMENT: Readonly<Record<string, string>> = {
  ...environmentWithoutGit(),
  GIT_CONFIG_GLOBAL: devNull,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_EDITOR: 'false',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.invalid',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.invalid',
};

const RUN_BLOCK = 'run: |\n';
const STEP_INDENT = 10;

interface Origin {
  readonly root: string;
  readonly repository: string;
  readonly onMain: string;
  readonly offMain: string;
}

interface CheckoutShape {
  readonly name: string;
  readonly checkout: (origin: Origin, work: string) => void;
}

const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), 'dockit-release-tag-')));
after(() => rmSync(scratch, { recursive: true, force: true }));

function git(cwd: string, ...gitArguments: string[]): string {
  const run = spawnSync('git', gitArguments, { cwd, env: GIT_ENVIRONMENT, encoding: 'utf-8' });
  assert.equal(run.status, 0, `git ${gitArguments.join(' ')}: ${run.stderr}`);
  return run.stdout.trim();
}

function verifyTagStepScript(): string {
  const job = sliceFrom(releaseWorkflow(), '\n  verify-published-release:');
  const step = sliceFrom(job, '- name: Verify published tag is on main');
  const block = step.slice(indexIn(step, RUN_BLOCK) + RUN_BLOCK.length).split('\n\n')[0] ?? '';
  return block.split('\n').map(line => line.slice(STEP_INDENT)).join('\n');
}

function verify(work: string, tag: string, sha: string): ReturnType<typeof spawnSync> {
  const env = { ...GIT_ENVIRONMENT, TAG_NAME: tag, GITHUB_SHA: sha };
  return spawnSync('bash', ['-e', '-c', verifyTagStepScript()], { cwd: work, env, encoding: 'utf-8', timeout: 60_000 });
}

function makeOrigin(): Origin {
  const repository = path.join(scratch, 'origin');
  git(scratch, 'init', '-q', '-b', 'main', repository);
  git(repository, 'commit', '-q', '--allow-empty', '-m', 'chore(release): v9.9.9');
  git(repository, 'tag', '-a', 'v9.9.9', '-m', 'v9.9.9');
  const onMain = git(repository, 'rev-parse', 'HEAD');
  git(repository, 'checkout', '-q', '-b', 'side');
  git(repository, 'commit', '-q', '--allow-empty', '-m', 'off main');
  git(repository, 'tag', '-a', 'v9.9.8', '-m', 'v9.9.8');
  return { root: scratch, repository, onMain, offMain: git(repository, 'rev-parse', 'HEAD') };
}

function cloneWithLightweightTagsAsActionsCheckoutV4LeftAReleaseEvent(origin: Origin, work: string): void {
  git(origin.root, 'clone', '-q', '--no-tags', origin.repository, work);
  git(work, 'fetch', '-q', '--no-tags', 'origin', 'side');
  git(work, 'tag', 'v9.9.9', origin.onMain);
  git(work, 'tag', 'v9.9.8', origin.offMain);
}

function fetchAnnotatedTagsAsActionsCheckoutV7LeavesAReleaseEvent(origin: Origin, work: string): void {
  git(origin.root, 'init', '-q', work);
  git(work, 'remote', 'add', 'origin', origin.repository);
  git(work, 'fetch', '-q', '--prune', 'origin', '+refs/heads/*:refs/remotes/origin/*', '+refs/tags/*:refs/tags/*');
}

const CHECKOUT_SHAPES: readonly CheckoutShape[] = [
  { name: 'clone_with_lightweight_tags_as_actions_checkout_v4_left_a_release_event', checkout: cloneWithLightweightTagsAsActionsCheckoutV4LeftAReleaseEvent },
  { name: 'fetch_annotated_tags_as_actions_checkout_v7_leaves_a_release_event', checkout: fetchAnnotatedTagsAsActionsCheckoutV7LeavesAReleaseEvent },
];

test('publishing a release checks its tag in a checkout of that tag', () => {
  const origin = makeOrigin();
  for (const shape of CHECKOUT_SHAPES) {
    const work = path.join(scratch, shape.name);
    shape.checkout(origin, work);
    const onMain = verify(work, 'v9.9.9', origin.onMain);
    assert.equal(onMain.status, 0, `${shape.name}: ${String(onMain.stderr)}`);
    assert.notEqual(verify(work, 'v9.9.8', origin.offMain).status, 0, `${shape.name}: a tag off main must not publish`);
  }
});

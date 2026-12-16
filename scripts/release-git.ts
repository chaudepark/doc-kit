import { type SpawnSyncReturns, type StdioOptions, spawnSync } from 'node:child_process';
import { environmentWithout } from './schemas/environment.ts';
import { type LoggedCommit, firstNonEmptyLine, loggedCommits } from './schemas/git-output.ts';
import { ReleaseError, validateVersion } from './release-version.ts';

export interface RunOptions {
  readonly cwd: string;
  readonly capture?: boolean;
  readonly check?: boolean;
}

export interface GitPreconditions {
  readonly allowBranch?: boolean | undefined;
  readonly skipFetch?: boolean | undefined;
}

const STRIPPED_GIT_ENVIRONMENT = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_PREFIX'];
const OUTPUT_LIMIT = 1 << 30;

export class CalledProcessError extends Error {
  readonly returncode: number | null;
  readonly stderr: string | null;

  constructor(command: readonly string[], result: SpawnSyncReturns<string>) {
    const how = result.status === null ? `was killed by ${result.signal}` : `exited with status ${result.status}`;
    super(`\`${command.join(' ')}\` ${how}`);
    this.returncode = result.status;
    this.stderr = result.stderr ?? null;
  }
}

export class Interrupted extends Error {}

const stdioFor = (capture: boolean): StdioOptions => (capture ? ['inherit', 'pipe', 'pipe'] : 'inherit');

export function run(command: readonly string[], { cwd, capture = true, check = true }: RunOptions): SpawnSyncReturns<string> {
  const [program = '', ...programArguments] = command;
  const result = spawnSync(program, programArguments, { cwd, env: environmentWithout(STRIPPED_GIT_ENVIRONMENT), stdio: stdioFor(capture), encoding: 'utf-8', maxBuffer: OUTPUT_LIMIT });
  if (result.error !== undefined) throw result.error;
  if (result.signal === 'SIGINT') throw new Interrupted('KeyboardInterrupt');
  if (check && result.status !== 0) throw new CalledProcessError(command, result);
  return result;
}

export const git = (repo: string, gitArguments: readonly string[], check: boolean = true): SpawnSyncReturns<string> => run(['git', ...gitArguments], { cwd: repo, check });

export function getPreviousTag(repo: string): string | null {
  const listed = git(repo, ['tag', '--list', 'v*', '--sort=-v:refname'], false);
  return listed.status === 0 ? firstNonEmptyLine(listed.stdout) : null;
}

function verifyRevision(repo: string, sinceRev: string): void {
  const verify = git(repo, ['rev-parse', '--verify', `${sinceRev}^{commit}`], false);
  if (verify.status !== 0) throw new ReleaseError(`invalid --since revision ${JSON.stringify(sinceRev)}: ${verify.stderr.trim() || 'not found'}`);
}

export function collectCommitsSince(repo: string, sinceRev: string | null | undefined): LoggedCommit[] {
  if (sinceRev) verifyRevision(repo, sinceRev);
  const log = git(repo, ['log', sinceRev ? `${sinceRev}..HEAD` : 'HEAD', '--no-merges', '--pretty=format:%h%x09%s']);
  return loggedCommits(log.stdout)
    .filter(([, subject]) => !subject.startsWith('chore(release):'))
    .map(([sha, subject]) => [sha.trim(), subject.trim()]);
}

export function refreshCargoLock(repo: string): void {
  run(['cargo', 'update', '--workspace', '--offline'], { cwd: repo, capture: false });
}

function checkOrigin(repo: string, tag: string): void {
  git(repo, ['fetch', 'origin', 'main', '--tags']);
  const head = git(repo, ['rev-parse', 'HEAD']).stdout.trim();
  const origin = git(repo, ['rev-parse', 'origin/main']).stdout.trim();
  if (head !== origin) throw new ReleaseError(`HEAD (${head.slice(0, 7)}) does not match origin/main (${origin.slice(0, 7)}); pull or push before releasing`);
  if (git(repo, ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`]).stdout.trim()) throw new ReleaseError(`tag ${tag} already exists on origin`);
}

const hasTag = (repo: string, tag: string): boolean => git(repo, ['rev-parse', '-q', '--verify', `refs/tags/${tag}`], false).status === 0;

export function checkGitPreconditions(repo: string, version: string, { allowBranch, skipFetch }: GitPreconditions = {}): void {
  const status = git(repo, ['status', '--porcelain']).stdout.trim();
  if (status) throw new ReleaseError(`working tree is not clean:\n${status}`);
  const branch = git(repo, ['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim();
  if (!allowBranch && branch !== 'main') throw new ReleaseError(`must release from branch 'main' (currently on ${JSON.stringify(branch)})`);
  const tag = `v${version}`;
  if (hasTag(repo, tag)) throw new ReleaseError(`tag ${tag} already exists locally`);
  if (!skipFetch) checkOrigin(repo, tag);
}

export function promoteStable(repo: string, version: string): string {
  validateVersion(version);
  const tag = `v${version}`;
  if (!hasTag(repo, tag)) throw new ReleaseError(`no tag ${tag} here: release it first`);
  git(repo, ['push', 'origin', `${tag}^{commit}:refs/heads/stable`]);
  return tag;
}

#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { isOsError, messageOf } from './failures.ts';
import { changelogNotes } from './release-changelog.ts';
import { CalledProcessError, Interrupted, promoteStable } from './release-git.ts';
import { ReleaseError, validateVersion } from './release-version.ts';
import { REPO } from './repository.ts';
import { type ReleaseFlags, releaseCommandLine } from './schemas/release-command-line.ts';

const PROG = 'release.ts';
const USAGE = `usage: ${PROG} [-h] [--dry-run] [--since SINCE] [--allow-branch]
                  [--skip-fetch] [--skip-ci] [--notes] [--check-tag]
                  [--promote-stable]
                  version
`;
const HELP = `${USAGE}
Prepare a doc-kit release commit and annotated tag.

positional arguments:
  version           Release version in strict X.Y.Z format (e.g. 1.0.0)

options:
  -h, --help        show this help message and exit
  --dry-run         Preview changes without modifying any files
  --since SINCE     Git revision to collect CHANGELOG commits from (default:
                    latest v* tag)
  --allow-branch    Allow running outside the main branch
  --skip-fetch      Skip fetching and checking origin/main
  --skip-ci         Skip running make ci before committing
  --notes           Print the CHANGELOG.md section of VERSION (the release
                    notes) and exit
  --check-tag       Check that the manifests say VERSION and HEAD is on
                    origin/main, and exit
  --promote-stable  Fast-forward origin's stable branch, which the plugin
                    marketplace installs, to vVERSION
`;

function failed(prefix: string, error: unknown): number {
  console.error(`${prefix}: ${messageOf(error)}`);
  return 1;
}

async function checkTagProblems(version: string, skipFetch: boolean): Promise<string[]> {
  try {
    const { checkTag } = await import('./release-run.ts');
    return checkTag(REPO, version, { skipFetch });
  } catch (error) {
    if (!(error instanceof ReleaseError || error instanceof CalledProcessError || isOsError(error))) throw error;
    return [messageOf(error)];
  }
}

async function checkTagCommand(version: string, skipFetch: boolean): Promise<number> {
  const problems = await checkTagProblems(version, skipFetch);
  for (const problem of problems) console.error(`release check failed: ${problem}`);
  if (problems.length === 0) console.log(`ok: the manifests say ${version} and HEAD is on origin/main`);
  return problems.length > 0 ? 1 : 0;
}

function promoteStableCommand(version: string): number {
  try {
    console.log(`ok: stable is now ${promoteStable(REPO, version)}`);
  } catch (error) {
    if (!(error instanceof ReleaseError || error instanceof CalledProcessError)) throw error;
    console.error(`promote failed: ${(error instanceof CalledProcessError && error.stderr) || error.message}`);
    return 1;
  }
  return 0;
}

function notesCommand(version: string): number {
  try {
    validateVersion(version);
    process.stdout.write(changelogNotes(fs.readFileSync(path.join(REPO, 'CHANGELOG.md'), 'utf-8'), version));
  } catch (error) {
    if (!(error instanceof ReleaseError || isOsError(error))) throw error;
    return failed('release failed', error);
  }
  return 0;
}

async function releaseCommand(version: string, flags: ReleaseFlags): Promise<number> {
  try {
    const { runRelease } = await import('./release-run.ts');
    runRelease(REPO, version, flags);
  } catch (error) {
    if (error instanceof Interrupted) {
      console.error(error.message);
      process.kill(process.pid, 'SIGINT');
      return 130;
    }
    if (!(error instanceof ReleaseError || error instanceof CalledProcessError)) throw error;
    return failed('release failed', error);
  }
  return 0;
}

export async function main(): Promise<number> {
  const commandLine = releaseCommandLine();
  if (commandLine.kind === 'help') process.stdout.write(HELP);
  if (commandLine.kind === 'usage') process.stderr.write(`${USAGE}${PROG}: error: ${commandLine.message}\n`);
  if (commandLine.kind !== 'release') return commandLine.kind === 'help' ? 0 : 2;
  const { version, flags } = commandLine;
  if (flags.promoteStable) return promoteStableCommand(version);
  if (flags.checkTag) return checkTagCommand(version, flags.skipFetch);
  if (flags.notes) return notesCommand(version);
  return releaseCommand(version, flags);
}

if (import.meta.main) process.exitCode = await main();

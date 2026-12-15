import { commitMessageProblems, reportedExitCode } from './conventional-commit.ts';
import { GitFailure, git } from './git.ts';
import { quoted } from './quote.ts';
import { type CommitMessageCommand, commitMessageCommand } from './schemas/command-line.ts';
import { parseCommitMessage, readCommitMessageFile } from './schemas/commit-message.ts';
import { objectNames } from './schemas/push.ts';
import { strip } from './schemas/text.ts';

function commitProblems(sha: string): string[] {
  const message = parseCommitMessage(git(['log', '-1', '--format=%B', sha]));
  return commitMessageProblems(message).map(problem => `${sha.slice(0, 12)}: ${problem}`);
}

function rangeProblems(revision: string): string[] {
  const listing = revision.includes('..') ? git(['rev-list', '--no-merges', revision]) : git(['rev-list', '-1', revision]);
  return objectNames(listing).flatMap(commitProblems);
}

function lintRange(revision: string): number {
  try {
    return reportedExitCode(rangeProblems(revision));
  } catch (failure) {
    if (!(failure instanceof GitFailure)) throw failure;
    process.stderr.write(`commit-lint: cannot read ${quoted(revision)}: ${strip(failure.stderr)}\n`);
    return 2;
  }
}

function exitCode(command: CommitMessageCommand): number {
  switch (command.kind) {
    case 'range':
      return lintRange(command.revision);
    case 'message':
      return reportedExitCode(commitMessageProblems(parseCommitMessage(command.text)));
    case 'file':
      return reportedExitCode(commitMessageProblems(readCommitMessageFile(command.path)));
    case 'usage':
      process.stderr.write('usage: commit-msg <file> | --message <text> | --range <rev>\n');
      return 2;
  }
}

process.exitCode = exitCode(commitMessageCommand());

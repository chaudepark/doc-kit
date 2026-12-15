import { quoted } from './quote.ts';
import type { CommitMessage } from './schemas/commit-message.ts';
import { WHITESPACE } from './schemas/text.ts';

export const COMMIT_TYPES = ['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert'] as const;

const HEADER = new RegExp(`^(${COMMIT_TYPES.join('|')})(\\([a-z0-9._/-]+\\))?(!)?:[${WHITESPACE}]+([^${WHITESPACE}].*)$`);
const EXEMPT = /^(Merge |Revert |fixup! |squash! )/;
const MAX_HEADER_LENGTH = 100;

export function commitMessageProblems(message: CommitMessage): string[] {
  const { header } = message;
  if (header === '') return ['Commit message header cannot be empty.'];
  if (EXEMPT.test(header)) return [];
  const length = [...header].length;
  return [
    length > MAX_HEADER_LENGTH ? `Header is too long (${length} > ${MAX_HEADER_LENGTH} chars): ${header}` : '',
    HEADER.test(header) ? '' : `Invalid Conventional Commit header: ${quoted(header)}`,
    header.endsWith('.') ? 'Header should not end with a period.' : '',
    message.separatedFromBody ? '' : 'Add a blank line between the header and the commit body.',
  ].filter(problem => problem !== '');
}

const EXPECTED_FORMAT = [
  '',
  'Expected format: <type>(<optional-scope>): <subject>',
  `Allowed types  : ${COMMIT_TYPES.join(', ')}`,
  'Examples       : feat(desktop): add native save dialog',
  '                 fix(css): tighten mobile table wrapping',
];

export function reportedExitCode(problems: readonly string[]): number {
  if (problems.length === 0) return 0;
  const lines = ['commit-lint failed:', ...problems.map(problem => `  - ${problem}`), ...EXPECTED_FORMAT];
  process.stderr.write(`${lines.join('\n')}\n`);
  return 1;
}

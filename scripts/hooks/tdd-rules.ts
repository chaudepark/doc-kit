export type TestKind = 'suites' | 'rust' | 'rust-or-suites';

export interface ImplementationRule {
  readonly glob: string;
  readonly pattern: RegExp;
  readonly tests: TestKind;
}

export const RULES: readonly ImplementationRule[] = [
  { glob: 'packages/cli/src/**/*.{js,ts}', pattern: /^packages\/cli\/src\/.+\.[jt]s$/, tests: 'suites' },
  { glob: 'packages/cli/studio/js/**/*.{js,ts}', pattern: /^packages\/cli\/studio\/js\/.+\.[jt]s$/, tests: 'suites' },
  { glob: 'packages/cli/cli/**/*.{js,ts}', pattern: /^packages\/cli\/cli\/.+\.[jt]s$/, tests: 'suites' },
  { glob: 'packages/cli/bin/**/*.{js,ts}', pattern: /^packages\/cli\/bin\/.+\.[jt]s$/, tests: 'suites' },
  { glob: 'packages/cli/studio/index.html', pattern: /^packages\/cli\/studio\/index\.html$/, tests: 'suites' },
  { glob: 'skills/doc-kit/scripts/dockit', pattern: /^skills\/doc-kit\/scripts\/dockit$/, tests: 'suites' },
  { glob: 'scripts/*.py', pattern: /^scripts\/[^/]+\.py$/, tests: 'suites' },
  { glob: 'scripts/**/*.{js,ts}', pattern: /^scripts\/.+\.[jt]s$/, tests: 'suites' },
  { glob: '.githooks/*', pattern: /^\.githooks\/[^/]+$/, tests: 'suites' },
  { glob: 'crates/*/src/**/*.rs', pattern: /^crates\/[^/]+\/src\/.+\.rs$/, tests: 'rust' },
  { glob: 'apps/desktop/src-tauri/src/**/*.rs', pattern: /^apps\/desktop\/src-tauri\/src\/.+\.rs$/, tests: 'rust-or-suites' },
];

export const SUITES = /^tests\/(test\.py|spec\/.+|fixtures\/.+|node\/[^/]+\.test\.[jt]s)$/;
export const SUITES_TEXT = 'tests/test.py, tests/node/*.test.{js,ts}, tests/spec/ or tests/fixtures/';

const TEST_KINDS: readonly TestKind[] = ['suites', 'rust', 'rust-or-suites'];
const TESTS_OF: Readonly<Record<TestKind, string>> = {
  suites: 'a change to `tests/test.py`, `tests/node/*.test.{js,ts}`, `tests/spec/` or `tests/fixtures/`',
  rust: "a change inside the file's own `#[cfg(test)]` module",
  'rust-or-suites': 'either of the two above (the IPC contract tests live in `tests/node/desktop-*.test.ts`)',
};

export const testKindOf = (path: string): TestKind | undefined => RULES.find(rule => rule.pattern.test(path))?.tests;

function tableRow(kind: TestKind): string {
  const globs = RULES.filter(rule => rule.tests === kind).map(rule => `\`${rule.glob}\``);
  return `| ${globs.join(', ')} | ${TESTS_OF[kind]} |`;
}

export function table(): string {
  const rows = ['| Implementation staged | Its test, in the same commit |', '| --- | --- |', ...TEST_KINDS.map(tableRow)];
  return `${rows.join('\n')}\n`;
}

import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { HOOKS, expectShell, installHook, shell, tempDir } from './gate-helpers.ts';

export const GATE = `${HOOKS}/tdd-gate`;
export const RUST = 'crates/dockit-core/src/scope.rs';
export const RUST_SOURCE =
  'pub fn f() -> u8 {\n    1\n}\n\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn f_is_one() {\n        assert_eq!(super::f(), 1);\n    }\n}\n';

const FILES: Readonly<Record<string, string>> = {
  'skills/doc-kit/scripts/dockit': '#!/usr/bin/env node\n',
  'packages/cli/src/enhance.js': '// enhance\n',
  'packages/cli/assets/enhance.js': '// minified enhance\n',
  'packages/cli/studio/js/app.js': '// app\n',
  'packages/cli/studio/index.html': '<!doctype html>\n',
  'packages/cli/studio/styles/studio.css': 'body {}\n',
  'packages/cli/cli/main.js': '// main\n',
  'packages/cli/bin/dockit.js': '// bin\n',
  'tests/node/cli.test.js': '// node tests\n',
  'tests/node/schemas.test.ts': '// node tests\n',
  'packages/cli/cli/schemas/args.ts': '// args\n',
  'scripts/ci-plan.ts': '// ci plan\n',
  'scripts/hooks/tdd-gate.ts': '// tdd gate\n',
  'scripts/hooks/schemas/staged.ts': '// staged\n',
  'tests/node/fixture.json': '{}\n',
  'scripts/release.py': '# release\n',
  'scripts/ci-plan.js': '// ci plan\n',
  'tests/test.py': '# tests\n',
  'tests/fixtures/golden/x.json': '{}\n',
  'tests/spec/01-x.md': '# x\n',
  'docs/syntax.md': '# syntax\n',
  [RUST]: RUST_SOURCE,
};

export function writeRepoFile(repo: string, rel: string, text: string): void {
  mkdirSync(path.dirname(`${repo}/${rel}`), { recursive: true });
  writeFileSync(`${repo}/${rel}`, text, 'utf-8');
}

export function touch(repo: string, ...rels: readonly string[]): void {
  for (const rel of rels) appendFileSync(`${repo}/${rel}`, rel.endsWith('.rs') ? '\n// changed\n' : '\n# changed\n', 'utf-8');
}

export async function subject(repo: string): Promise<string> {
  return (await shell(repo, 'git log -1 --format=%s')).stdout.trim();
}

export async function tddRepo(): Promise<string> {
  const repo = tempDir();
  for (const [rel, text] of Object.entries(FILES)) writeRepoFile(repo, rel, text);
  await expectShell(repo, 'git init -q -b main && git add -A && git commit -q -m start', { code: 0 });
  installHook(repo, 'pre-commit', `exec "${GATE}" pre`);
  installHook(repo, 'post-commit', `exec "${GATE}" post`);
  return repo;
}

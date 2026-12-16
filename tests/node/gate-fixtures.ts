import assert from 'node:assert/strict';
import fs from 'node:fs';
import { dockit, REPO } from './run.ts';
import type { EnvironmentOverrides } from './schemas/run-environment.ts';

export const SRC_CSS = `${REPO}/packages/cli/src/kit.css`;
export const SRC_SAMPLE = `${REPO}/apps/web/sample.md`;

export const RUNBOOK_MD = `---
badge: v1.0
lead: Quick runbook with flow and checklist.
---

# Release Runbook

:::flow Release Pipeline
Write Markdown -> Run doctor -> Publish HTML & PDF
:::

## Checklist

- [x] Verify tests pass
- [ ] Send the release note

:::warn Caution
Double-check staging before release.
:::

\`\`\`sh
dockit html release.md
\`\`\`
`;

export const readUtf8 = (file: string): string => fs.readFileSync(file, 'utf-8');

export function writeExecutable(file: string, text: string): string {
  fs.writeFileSync(file, text, { mode: 0o755 });
  return file;
}

export function assertDockitFails(args: readonly string[], needle: string, env: EnvironmentOverrides = {}): void {
  const run = dockit(args, { env });
  assert.notEqual(run.code, 0, run.stdout);
  assert.ok(run.stderr.includes(needle), run.stderr);
}

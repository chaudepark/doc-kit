import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';
import { fileURLToPath } from 'node:url';

export const REPO = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
export const DOCKIT_JS = `${REPO}/packages/cli/bin/dockit.ts`;
export const NO_BROWSER = `${REPO}/tests/no-browser-in-tests`;

const made = [];

afterAll(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

export function temporaryDirectory(prefix = 'dockit-test-') {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  made.push(dir);
  return dir;
}

export function dockit(args, { cwd = REPO, env = {}, input = '' } = {}) {
  const result = spawnSync(process.execPath, [DOCKIT_JS, ...args], {
    cwd,
    env: { ...process.env, DOCKIT_BROWSER: NO_BROWSER, ...env },
    input,
    encoding: 'utf-8',
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './run.js';

export const GOLDEN_DIR = `${REPO}/tests/fixtures/golden`;
const UPDATING = process.env.DOCKIT_UPDATE_GOLDEN === '1';

export function assertGolden(name, actual) {
  const file = `${GOLDEN_DIR}/${name}`;
  if (UPDATING) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, actual);
    return;
  }
  assert.ok(fs.existsSync(file), `no golden file tests/fixtures/golden/${name} (DOCKIT_UPDATE_GOLDEN=1 writes it)`);
  assert.equal(actual, fs.readFileSync(file, 'utf-8'), `differs from tests/fixtures/golden/${name} (DOCKIT_UPDATE_GOLDEN=1 rewrites it from this output)`);
}

export const assertGoldenJson = (name, value) => assertGolden(name, JSON.stringify(value, null, 1) + '\n');

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readRepoText } from './repository-helpers.ts';
import { renovateSettings } from './schemas/repository-json.ts';

test('renovate batches updates into few weekly pull requests', () => {
  const renovate = renovateSettings(readRepoText('renovate.json'));
  assert.ok(renovate.hasSchedule, 'updates arrive on a schedule, not one PR per release');
  assert.ok(renovate.prConcurrentLimit <= 3);
  assert.ok(renovate.groupNames.includes('GitHub Actions'));
  assert.ok(renovate.groupNames.includes('dev tools'));
});

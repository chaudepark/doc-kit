import assert from 'node:assert/strict';
import { test } from 'vitest';
import { BENCH_INPUTS, REFERENCE_CALIBRATION_MS, REFERENCE_MACHINE, generatedInputs, measureInterleaved, median, readBenchInput, slowdownOf } from './bench.ts';
import { runsOnCi } from './schemas/run-environment.ts';

interface Attempt {
  readonly compileMedian: number;
  readonly slowdown: number;
  readonly budget: number;
  readonly ok: boolean;
}

const SKIP_ON_CI = runsOnCi() ? 'timing budgets hold locally in make ci: shared CI runners are slower and too noisy for them' : false;

test('the bench inputs are the ones node tests/node/bench.ts --write-inputs generates issue 131', () => {
  for (const [file, text] of Object.entries(generatedInputs(readBenchInput('small.md.txt')))) {
    assert.equal(readBenchInput(file), text, `${file} is stale: run node tests/node/bench.ts --write-inputs`);
  }
});

test('the bench inputs are a small page, a long-lined LLM report and a many-lined document issue 131', () => {
  const lineCount = (text: string): number => text.split('\n').length;
  const longLines = readBenchInput('long-lines.md.txt'), manyLines = readBenchInput('many-lines.md.txt');
  assert.ok(lineCount(readBenchInput('small.md.txt')) < 400);
  assert.ok(longLines.length >= 150 * 1024 && lineCount(longLines) < 400, 'about 150 KB in a few hundred long lines');
  assert.ok(lineCount(manyLines) >= 5000, 'at least 5,000 lines');
});

function attemptWithinBudget(raw: string, budgetMs: number): Attempt {
  const { compile, calibration } = measureInterleaved(raw, { warmup: 10, rounds: 25 });
  const compileMedian = median(compile), slowdown = slowdownOf(median(calibration));
  return { compileMedian, slowdown, budget: budgetMs * slowdown, ok: compileMedian < budgetMs * slowdown };
}

const describeAttempt = ({ compileMedian, budget, slowdown }: Attempt): string => `median ${compileMedian.toFixed(2)} ms, budget ${budget.toFixed(2)} ms (x ${slowdown.toFixed(2)})`;

for (const { name, file, budgetMs } of BENCH_INPUTS) {
  if (!budgetMs) continue;
  test.skipIf(SKIP_ON_CI)(`compileMd on the ${name} input stays within ${budgetMs} ms median issue 131`, { tags: ['timing-budget'] }, async context => {
    const attempt = attemptWithinBudget(readBenchInput(file), budgetMs);
    await context.annotate(describeAttempt(attempt));
    assert.ok(
      attempt.ok,
      `${file}: ${describeAttempt(attempt)}. The budget is ${budgetMs} ms times how much slower than ${REFERENCE_CALIBRATION_MS} ms (${REFERENCE_MACHINE}) the calibration loop ran, interleaved with the compiles; make bench prints the table`,
    );
  });
}

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BENCH_INPUTS, REFERENCE_CALIBRATION_MS, REFERENCE_MACHINE, generatedInputs, measureInterleaved, median, readBenchInput, slowdownOf } from './bench.js';

const ATTEMPTS = 3;
const SKIP_ON_CI = process.env.CI ? 'timing budgets hold locally in make ci: shared CI runners are slower and too noisy for them' : false;

test('the bench inputs are the ones node tests/node/bench.js --write-inputs generates issue 131', () => {
  for (const [file, text] of Object.entries(generatedInputs(readBenchInput('small.md.txt')))) {
    assert.equal(readBenchInput(file), text, `${file} is stale: run node tests/node/bench.js --write-inputs`);
  }
});

test('the bench inputs are a small page, a long-lined LLM report and a many-lined document issue 131', () => {
  const lineCount = text => text.split('\n').length;
  const longLines = readBenchInput('long-lines.md.txt'), manyLines = readBenchInput('many-lines.md.txt');
  assert.ok(lineCount(readBenchInput('small.md.txt')) < 400);
  assert.ok(longLines.length >= 150 * 1024 && lineCount(longLines) < 400, 'about 150 KB in a few hundred long lines');
  assert.ok(lineCount(manyLines) >= 5000, 'at least 5,000 lines');
});

function attemptWithinBudget(raw, budgetMs) {
  const { compile, calibration } = measureInterleaved(raw, { warmup: 10, rounds: 25 });
  const compileMedian = median(compile), slowdown = slowdownOf(median(calibration));
  return { compileMedian, slowdown, budget: budgetMs * slowdown, ok: compileMedian < budgetMs * slowdown };
}

function attemptsUntilWithinBudget(raw, budgetMs) {
  const attempts = [];
  while (attempts.length < ATTEMPTS && !attempts.some(attempt => attempt.ok)) attempts.push(attemptWithinBudget(raw, budgetMs));
  return attempts;
}

const describeAttempt = ({ compileMedian, budget, slowdown }) => `median ${compileMedian.toFixed(2)} ms, budget ${budget.toFixed(2)} ms (x ${slowdown.toFixed(2)})`;

for (const input of BENCH_INPUTS.filter(each => each.budgetMs)) {
  test(`compileMd on the ${input.name} input stays within ${input.budgetMs} ms median issue 131`, { skip: SKIP_ON_CI }, t => {
    const attempts = attemptsUntilWithinBudget(readBenchInput(input.file), input.budgetMs);
    t.diagnostic(attempts.map(describeAttempt).join('; '));
    assert.ok(
      attempts.at(-1).ok,
      `${input.file}: ${attempts.map(describeAttempt).join('; ')}. The budget is ${input.budgetMs} ms times how much slower than ${REFERENCE_CALIBRATION_MS} ms (${REFERENCE_MACHINE}) the calibration loop ran, interleaved with the compiles; make bench prints the table`,
    );
  });
}

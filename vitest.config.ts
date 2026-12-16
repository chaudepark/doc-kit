import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/node/*.test.{js,ts}'],
    pool: 'forks',
    maxWorkers: '50%',
    execArgv: ['--max-old-space-size=512'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    restoreMocks: true,
    unstubEnvs: true,
    strictTags: true,
    tags: [
      {
        name: 'timing-budget',
        description: 'A wall-clock budget: a busy machine can miss it once, a regression misses it on every attempt',
        retry: { count: 2, delay: 1000 },
      },
    ],
  },
});

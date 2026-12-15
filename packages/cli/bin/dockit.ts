#!/usr/bin/env node
import { main } from '../cli/main.js';
import { commandLineArguments } from '../cli/schemas/process.ts';

process.on('SIGINT', () => {
  if (process.listenerCount('SIGINT') > 1) return;
  process.stderr.write('\n');
  process.exit(130);
});
const exitCode: unknown = await main(commandLineArguments());
process.exitCode = typeof exitCode === 'number' ? exitCode : undefined;

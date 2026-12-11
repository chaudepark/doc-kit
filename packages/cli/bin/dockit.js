#!/usr/bin/env node
import { main } from '../cli/main.js';

process.on('SIGINT', () => {
  if (process.listenerCount('SIGINT') > 1) return;
  process.stderr.write('\n');
  process.exit(130);
});
process.exitCode = await main(process.argv.slice(2));

import { spawnSync } from 'node:child_process';
import { REPO, ZIZMOR_ARGUMENTS, actionlintArguments, ensureWorkflowTools } from './workflow-tools.ts';

const WORKFLOWS = '.github/workflows';

function run(command: string, argv: readonly string[]): number {
  const result = spawnSync(command, argv, { cwd: REPO, stdio: 'inherit' });
  if (result.error !== undefined) throw result.error;
  return result.status ?? 1;
}

async function lintWorkflows(): Promise<number> {
  const tools = await ensureWorkflowTools();
  const actionlint = run(tools.actionlint, actionlintArguments(tools.shellcheck));
  const zizmor = run(tools.zizmor, [...ZIZMOR_ARGUMENTS, WORKFLOWS]);
  return actionlint === 0 && zizmor === 0 ? 0 : 1;
}

process.exitCode = await lintWorkflows();

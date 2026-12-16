import { type ChildProcess, type SpawnSyncReturns, spawnSync } from 'node:child_process';
import os from 'node:os';
import { which } from '../packages/cli/cli/browser.ts';
import { currentEnvironment, environmentWithout } from './schemas/environment.ts';

export interface ProcessResult {
  readonly returncode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface RunPlace {
  readonly cwd: string;
  readonly env?: NodeJS.ProcessEnv;
}

const OUTPUT_LIMIT = 1 << 30;

export class SmokeFailure extends Error {}

export function fail(message: string): never {
  throw new SmokeFailure(`smoke-installed: ${message}`);
}

export const withoutNodeOptions = (): NodeJS.ProcessEnv => environmentWithout(['NODE_OPTIONS', 'NODE_PATH']);

function exitCode(result: SpawnSyncReturns<string>): number {
  if (result.status !== null) return result.status;
  return result.signal === null ? 1 : -os.constants.signals[result.signal];
}

export const exited = (child: ChildProcess): boolean => child.exitCode !== null || child.signalCode !== null;

export const programPath = (name: string, directories?: readonly string[]): string | null => (directories === undefined ? which(name) : which(name, directories));

export function run(command: readonly string[], { cwd, env = currentEnvironment() }: RunPlace): ProcessResult {
  const [program = '', ...programArguments] = command;
  const result = spawnSync(program, programArguments, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf-8', maxBuffer: OUTPUT_LIMIT });
  if (result.error !== undefined) throw result.error;
  return { returncode: exitCode(result), stdout: result.stdout, stderr: result.stderr };
}

export function must(command: readonly string[], place: RunPlace): ProcessResult {
  const result = run(command, place);
  if (result.returncode) fail(`\`${command.join(' ')}\` exited ${result.returncode}\n${result.stdout}${result.stderr}`);
  return result;
}

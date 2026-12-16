type JsonRecord = Readonly<Record<string, unknown>>;

export interface ProbedRun {
  readonly code: unknown;
  readonly stdout: string;
  readonly stderr: string;
}

export interface ProbedCommand {
  readonly options: string[];
  readonly help: ProbedRun;
}

export interface ParserProbe {
  readonly top: string[];
  readonly commands: Readonly<Record<string, ProbedCommand>>;
  readonly help: string;
  readonly invalid: string;
}

export interface InstalledPaths {
  readonly isRepoCheckout: unknown;
  readonly studioDir: unknown;
  readonly REPO_ROOT: unknown;
  readonly STUDIO_DIR: unknown;
  readonly SRC_CSS_PATH: string;
}

const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);

function recordOf(value: unknown, what: string): JsonRecord {
  if (isRecord(value)) return value;
  throw new TypeError(`${what} is not an object`);
}

function textOf(value: unknown, what: string): string {
  if (typeof value === 'string') return value;
  throw new TypeError(`${what} is not a string`);
}

function textsOf(value: unknown, what: string): string[] {
  if (Array.isArray(value)) return value.map((item: unknown, index) => textOf(item, `${what}[${index}]`));
  throw new TypeError(`${what} is not a list`);
}

function probedRun(value: unknown, what: string): ProbedRun {
  const run = recordOf(value, what);
  return { code: run['code'], stdout: textOf(run['out'], `${what}.out`), stderr: textOf(run['err'], `${what}.err`) };
}

function probedCommand([name, value]: readonly [string, unknown]): [string, ProbedCommand] {
  const command = recordOf(value, name);
  return [name, { options: textsOf(command['options'], `${name}.options`), help: probedRun(command['help'], `${name}.help`) }];
}

export function parserProbe(output: string): ParserProbe {
  const probe = recordOf(JSON.parse(output), 'the parser probe');
  const commands = Object.fromEntries(Object.entries(recordOf(probe['commands'], 'commands')).map(probedCommand));
  return { top: textsOf(probe['top'], 'top'), commands, help: textOf(probe['help'], 'help'), invalid: textOf(probe['invalid'], 'invalid') };
}

export const frozenDirectives = (text: string): string[] => textsOf(JSON.parse(text), 'the frozen directives');

export function installedPaths(output: string): InstalledPaths {
  const seen = recordOf(JSON.parse(output), 'the installed paths');
  return { isRepoCheckout: seen['isRepoCheckout'], studioDir: seen['studioDir'], REPO_ROOT: seen['REPO_ROOT'], STUDIO_DIR: seen['STUDIO_DIR'], SRC_CSS_PATH: textOf(seen['SRC_CSS_PATH'], 'SRC_CSS_PATH') };
}

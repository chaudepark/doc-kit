export interface PackageManifest {
  readonly packageManager: string;
  readonly devDependencies: Readonly<Record<string, string>>;
}

export interface CommentViolation {
  readonly path: string;
  readonly excerpt: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function parsedJson(text: string): unknown {
  const parsed: unknown = JSON.parse(text);
  return parsed;
}

function recordOf(value: unknown, what: string): Record<string, unknown> {
  if (isRecord(value)) return value;
  throw new TypeError(`${what} is not an object`);
}

function listOf(value: unknown, what: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new TypeError(`${what} is not a list`);
  return value.map((item: unknown) => item);
}

function textOf(value: unknown, what: string): string {
  if (typeof value === 'string') return value;
  throw new TypeError(`${what} is not a string`);
}

export function packageManifest(text: string): PackageManifest {
  const manifest = recordOf(parsedJson(text), 'package.json');
  const listed = Object.entries(recordOf(manifest['devDependencies'], 'package.json devDependencies'));
  const devDependencies = Object.fromEntries(listed.map(([name, version]) => [name, textOf(version, `the version of ${name}`)]));
  return { packageManager: textOf(manifest['packageManager'], 'package.json packageManager'), devDependencies };
}

export function oxlintRules(text: string): Readonly<Record<string, unknown>> {
  const config = recordOf(parsedJson(text), '.oxlintrc.json');
  return recordOf(config['rules'], '.oxlintrc.json rules');
}

export function ruleMaximum(setting: unknown): number {
  const options = listOf(setting, 'an oxlint rule setting')[1];
  const maximum = recordOf(options, 'an oxlint rule option')['max'];
  if (typeof maximum === 'number') return maximum;
  throw new TypeError('an oxlint rule option has no numeric max');
}

function commentViolation(value: unknown): CommentViolation {
  const violation = recordOf(value, 'an uncomment violation');
  return { path: textOf(violation['path'], 'its path'), excerpt: textOf(violation['excerpt'], 'its excerpt') };
}

export function commentViolations(output: string): CommentViolation[] {
  const report = recordOf(parsedJson(output), 'the uncomment report');
  return listOf(report['violations'], 'its violations').map(commentViolation);
}

const codeOf = (value: unknown): unknown => recordOf(value, 'a diagnostic')['code'];

export function oxlintCodes(output: string): unknown[] {
  const report = recordOf(parsedJson(output), 'the oxlint report');
  return listOf(report['diagnostics'], 'its diagnostics').map(codeOf);
}

const fieldOf = (value: unknown, field: string): string => textOf(recordOf(value, `a report entry with a ${field}`)[field], `its ${field}`);

export const zizmorAudits = (output: string): string[] => listOf(parsedJson(output), 'the zizmor report').map(finding => fieldOf(finding, 'ident'));

export const actionlintKinds = (output: string): string[] => listOf(parsedJson(output.trim() === '' ? '[]' : output), 'the actionlint report').map(error => fieldOf(error, 'kind'));

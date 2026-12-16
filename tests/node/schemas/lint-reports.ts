export interface StylelintResult {
  readonly source: string;
  readonly rules: readonly string[];
}

export interface OxlintDiagnostic {
  readonly filename: string;
  readonly code: string;
  readonly help: string | undefined;
  readonly message: string;
}

export interface EslintMessage {
  readonly ruleId: string | null;
  readonly message: string;
}

export interface EslintResult {
  readonly filePath: string;
  readonly messages: readonly EslintMessage[];
}

type JsonRecord = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);

function recordOf(value: unknown, what: string): JsonRecord {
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

const optionalTextOf = (value: unknown, what: string): string | undefined => (value === undefined || value === null ? undefined : textOf(value, what));

function parsedJson(text: string): unknown {
  const parsed: unknown = JSON.parse(text);
  return parsed;
}

function stylelintResult(value: unknown): StylelintResult {
  const result = recordOf(value, 'a stylelint result');
  const rules = listOf(result['warnings'], 'its warnings').map(warning => textOf(recordOf(warning, 'a warning')['rule'], 'its rule'));
  return { source: textOf(result['source'], 'its source'), rules };
}

export const stylelintResults = (output: string): StylelintResult[] => listOf(parsedJson(output), 'the stylelint report').map(stylelintResult);

function oxlintDiagnostic(value: unknown): OxlintDiagnostic {
  const diagnostic = recordOf(value, 'an oxlint diagnostic');
  const message = textOf(diagnostic['message'], 'its message');
  return { filename: textOf(diagnostic['filename'], 'its filename'), code: textOf(diagnostic['code'], 'its code'), help: optionalTextOf(diagnostic['help'], 'its help'), message };
}

export const oxlintDiagnostics = (output: string): OxlintDiagnostic[] => listOf(recordOf(parsedJson(output), 'the oxlint report')['diagnostics'], 'its diagnostics').map(oxlintDiagnostic);

function eslintMessage(value: unknown): EslintMessage {
  const message = recordOf(value, 'an eslint message');
  return { ruleId: optionalTextOf(message['ruleId'], 'its rule id') ?? null, message: textOf(message['message'], 'its message') };
}

function eslintResult(value: unknown): EslintResult {
  const result = recordOf(value, 'an eslint result');
  return { filePath: textOf(result['filePath'], 'its file path'), messages: listOf(result['messages'], 'its messages').map(eslintMessage) };
}

export const eslintResults = (output: string): EslintResult[] => listOf(parsedJson(output), 'the eslint report').map(eslintResult);

export const jsonKeys = (text: string, what: string): string[] => Object.keys(recordOf(parsedJson(text), what));

export const tsconfigInclude = (text: string): string[] => listOf(recordOf(parsedJson(text), 'tsconfig.json')['include'], 'its include').map(item => textOf(item, 'an include'));

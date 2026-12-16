export const commandArguments = (): string[] => process.argv.slice(2);

export type ParsedArguments<Parsed> = { readonly ok: true; readonly parsed: Parsed } | { readonly ok: false; readonly message: string };

const isParseArgumentsError = (error: unknown): error is Error =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' && error.code.startsWith('ERR_PARSE_ARGS_');

export function parsedArguments<Parsed>(parse: () => Parsed): ParsedArguments<Parsed> {
  try {
    return { ok: true, parsed: parse() };
  } catch (error) {
    if (!isParseArgumentsError(error)) throw error;
    return { ok: false, message: error.message };
  }
}

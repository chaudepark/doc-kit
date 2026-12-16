export const currentEnvironment = (): NodeJS.ProcessEnv => process.env;

export const environmentWith = (added: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({ ...process.env, ...added });

export const environmentWithout = (names: readonly string[]): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(process.env).filter(([name]) => !names.includes(name)));

export const programSearchPath = (): string => process.env['PATH'] ?? '';

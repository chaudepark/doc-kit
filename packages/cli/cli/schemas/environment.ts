export type Environment = Readonly<Record<string, string | undefined>>;

export const environmentVariables = (): Environment => process.env;

export const isEnvironmentVariableSet = (name: string): boolean => name in process.env;

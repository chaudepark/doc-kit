export type EnvironmentOverrides = Readonly<Record<string, string | undefined>>;

const definedOnly = (environment: EnvironmentOverrides): Record<string, string> =>
  Object.fromEntries(Object.entries(environment).flatMap(([name, value]) => (value === undefined ? [] : [[name, value]])));

export const environmentOver = (overrides: EnvironmentOverrides): Record<string, string> => definedOnly({ ...process.env, ...overrides });

export const pathAndHome = (): Record<string, string> => definedOnly({ PATH: process.env['PATH'], HOME: process.env['HOME'] });

export const runsOnCi = (): boolean => Boolean(process.env['CI']);

export const askedToWriteInputs = (): boolean => process.argv.includes('--write-inputs');

export const pathOnly = (): Record<string, string> => definedOnly({ PATH: process.env['PATH'] });

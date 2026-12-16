export const insideTheAgent = (environment: Readonly<Record<string, string | undefined>>): boolean => environment['CLAUDECODE'] === '1';

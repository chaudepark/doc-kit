export const gitVariableNames = (): string[] => Object.keys(process.env).filter(name => name.startsWith('GIT_'));

export const searchPathVariable = (): string => process.env['PATH'] ?? '';

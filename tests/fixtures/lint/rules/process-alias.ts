const { argv } = process;

export const firstArgument = (): string | undefined => argv[2];

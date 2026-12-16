export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export const isOsError = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' && 'syscall' in error && typeof error.syscall === 'string';

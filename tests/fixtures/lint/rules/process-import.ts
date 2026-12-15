import { env } from 'node:process';

export const homeOf = (): string | undefined => env['HOME'];

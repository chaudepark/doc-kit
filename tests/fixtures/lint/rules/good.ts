const PORTS = [8080, 8081] as const;

type Settings = { host: string; port: number };

const DEFAULTS = { host: 'localhost', port: PORTS[0] } satisfies Settings;

export function portLabel(port: number): string {
  if (port < 1024) return 'privileged';
  return 'user';
}

export function sumOf(values: readonly number[]): number {
  let total = 0;
  for (let i = 0; i < values.length; i += 1) total += values[i] ?? 0;
  return total;
}

export const hostOf = (settings: Settings = DEFAULTS): string => settings.host;

export const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

export const ignoreFirst = (_: unknown, second: string): string => second;

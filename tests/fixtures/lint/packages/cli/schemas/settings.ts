type Settings = { port: number };

const isSettings = (value: unknown): value is Settings => typeof value === 'object' && value !== null && 'port' in value && typeof value.port === 'number';

export function settingsOf(text: string): Settings {
  const parsed: unknown = JSON.parse(text);
  if (isSettings(parsed)) return parsed;
  throw new TypeError('not settings');
}

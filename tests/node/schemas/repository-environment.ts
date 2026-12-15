export function environmentWith(overrides: Readonly<Record<string, string>>, without: readonly string[]): NodeJS.ProcessEnv {
  const kept = Object.entries(process.env).filter(([name]) => !without.includes(name));
  return { ...Object.fromEntries(kept), ...overrides };
}

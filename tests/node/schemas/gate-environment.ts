const NOT_INHERITED = /^(GIT_.*|CI)$/;

export function inheritedEnvironment(): Record<string, string> {
  const inherited: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && !NOT_INHERITED.test(name)) inherited[name] = value;
  }
  return inherited;
}

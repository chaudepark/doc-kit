export function environmentWithoutGit(): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith('GIT_') && value !== undefined) kept[key] = value;
  }
  return kept;
}

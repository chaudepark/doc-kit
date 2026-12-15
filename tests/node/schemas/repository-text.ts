const DEV_GROUP = /^\[dependency-groups\]\ndev = \[([\s\S]*?)\]$/m;

export const nulSeparated = (output: string): string[] => output.split('\0');

export function integerSetting(text: string, key: string): number {
  const found = new RegExp(`^${key} = (\\d+)$`, 'm').exec(text);
  if (found === null) throw new Error(`${key} is not set to a whole number`);
  return Number(found[1]);
}

export function devDependencyGroup(pyproject: string): string {
  const found = DEV_GROUP.exec(pyproject);
  if (found === null) throw new Error('pyproject.toml has no [dependency-groups] dev list');
  return found[1] ?? '';
}

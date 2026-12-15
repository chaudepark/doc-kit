export const nulSeparated = (output: string): string[] => output.split('\0');

export function integerSetting(text: string, key: string): number {
  const found = new RegExp(`^${key} = (\\d+)$`, 'm').exec(text);
  if (found === null) throw new Error(`${key} is not set to a whole number`);
  return Number(found[1]);
}

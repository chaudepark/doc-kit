const STRICT_VERSION = /^(\d+)\.(\d+)\.(\d+)$/;

export class ReleaseError extends Error {}

export function validateVersion(version: string): number[] {
  const found = STRICT_VERSION.exec(version);
  if (found === null) throw new ReleaseError(`invalid version ${JSON.stringify(version)}: expected strict X.Y.Z (e.g. 1.0.0)`);
  return found.slice(1).map(Number);
}

export const compareVersions = (left: readonly number[], right: readonly number[]): number =>
  left.map((part, position) => part - (right[position] ?? 0)).find(difference => difference !== 0) ?? 0;

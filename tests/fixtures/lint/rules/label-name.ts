export function firstLarge(values: readonly number[]): number {
  let found = 0;
  lb: for (const value of values) {
    found = value;
    if (value > 9) break lb;
  }
  return found;
}

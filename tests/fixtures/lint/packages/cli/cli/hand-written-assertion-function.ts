export function assertPort(value: unknown): asserts value is number {
  if (typeof value !== 'number') throw new TypeError('not a port');
}

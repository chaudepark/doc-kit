export function startTimer(): () => number {
  const started = performance.now();
  return () => performance.now() - started;
}

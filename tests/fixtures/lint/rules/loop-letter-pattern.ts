export const firstOf = (values: readonly number[]): number => {
  const [i] = values;
  return i ?? 0;
};

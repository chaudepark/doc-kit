export const lastIndexOf = (names: readonly string[], wanted: string): number => {
  let i = -1;
  names.forEach((name, position) => {
    if (name === wanted) i = position;
  });
  return i;
};

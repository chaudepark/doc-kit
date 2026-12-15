export function sizeOf(name: string): number {
  let size = 0;
  switch (name) {
    case 'small':
      size += 1;
    case 'large':
      size += 2;
      break;
  }
  return size;
}

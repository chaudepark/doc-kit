const isStoredWidth = (value: string | null): value is string => value !== null && /^\d+px$/.test(value);

export function savedSideWidth(): string | undefined {
  const width = localStorage.getItem('dk-side-w');
  return isStoredWidth(width) ? width : undefined;
}

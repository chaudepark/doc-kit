function isStoredWidth(value: string | null): value is string {
  return value !== null && /^\d+px$/.test(value);
}

function savedSideWidth(): string | undefined {
  const width = localStorage.getItem('dk-side-w');
  return isStoredWidth(width) ? width : undefined;
}

export type SideWidth = string;

export { savedSideWidth };

const STORED_WIDTH = /^\d+px$/;

export function savedSideWidth(): string | undefined {
  const width = localStorage.getItem('dk-side-w');
  return width !== null && STORED_WIDTH.test(width) ? width : undefined;
}

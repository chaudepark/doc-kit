const { localStorage: storage } = globalThis;

export const savedTheme = (): string | null => storage.getItem('theme');

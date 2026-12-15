const STORAGE = 'localStorage';

export const savedTheme = (): string | null => globalThis[STORAGE].getItem('theme');

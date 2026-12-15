const host = window;

export const savedTheme = (): string | null => host.localStorage.getItem('theme');

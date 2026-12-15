export const savedTheme = (host: { localStorage: Storage }): string | null => host['localStorage'].getItem('theme');

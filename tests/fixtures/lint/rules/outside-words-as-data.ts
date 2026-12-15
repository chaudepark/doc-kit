export const EVENT_NAMES = ['onmessage', 'onstorage', 'message', 'JSON', 'localStorage', '__TAURI__', 'process.env'] as const;

export const speechSupported = (): boolean => 'speechSynthesis' in window;

export const pageTitle = (): string => window.document.title;

export const serialized = (value: unknown): string => JSON.stringify(value);

export const followResize = (onResize: () => void): void => window.addEventListener('resize', onResize);

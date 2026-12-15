export const listenForSettings = (onChange: (event: StorageEvent) => void): void => window.addEventListener(`storage`, onChange);

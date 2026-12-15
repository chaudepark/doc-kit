export const currentHash = (): string => location.hash;

export const windowName = (): string => window.name;

export const cookies = (): string => document.cookie;

export const listenForFrames = (onFrame: (event: MessageEvent) => void): void => window.addEventListener('message', onFrame);

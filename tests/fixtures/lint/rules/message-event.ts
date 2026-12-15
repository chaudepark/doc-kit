export const listenForFrames = (onFrame: (event: MessageEvent) => void): void => window.addEventListener('message', onFrame);

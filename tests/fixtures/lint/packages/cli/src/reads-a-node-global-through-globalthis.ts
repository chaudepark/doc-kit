export const runsInNode = (): boolean => typeof globalThis.process === 'object';

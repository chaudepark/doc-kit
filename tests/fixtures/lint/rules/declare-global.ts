declare global {
  interface Window {
    studioVersion: string;
  }
}

export const versionLabel = (): string => 'Studio';

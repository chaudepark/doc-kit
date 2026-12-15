function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function manifestVersion(text: string): string | undefined {
  const manifest = parsedJson(text);
  if (typeof manifest !== 'object' || manifest === null || !('version' in manifest)) return undefined;
  return typeof manifest.version === 'string' && manifest.version ? manifest.version : undefined;
}

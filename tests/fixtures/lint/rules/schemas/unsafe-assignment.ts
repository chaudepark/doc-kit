export function settingsOf(text: string): unknown {
  const settings = JSON.parse(text);
  return settings;
}

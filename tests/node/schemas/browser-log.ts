export function browserArguments(text: string): string[] {
  const parsed: unknown = JSON.parse(text);
  if (Array.isArray(parsed) && parsed.every(item => typeof item === 'string')) return parsed.map(String);
  throw new TypeError('the stub browser logged no argument list');
}

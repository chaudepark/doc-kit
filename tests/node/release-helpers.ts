export function indexIn(text: string, needle: string): number {
  const position = text.indexOf(needle);
  if (position === -1) throw new Error(`${JSON.stringify(needle)} is not in the text`);
  return position;
}

export const sliceFrom = (text: string, start: string): string => text.slice(indexIn(text, start));

export const sliceBetween = (text: string, start: string, end: string): string => text.slice(indexIn(text, start), indexIn(text, end));

export function firstGroup(pattern: RegExp, text: string): string {
  const found = pattern.exec(text)?.[1];
  if (found === undefined) throw new Error(`${pattern} matches nothing`);
  return found;
}

export function makeTarget(makefile: string, target: string): string {
  return firstGroup(new RegExp(`^(${target}:.*(?:\\n\\t.*)+)`, 'm'), makefile);
}

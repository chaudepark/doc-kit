export function nothingYet<Item>(): Item | undefined {
  return undefined;
}

export const parsedAs = <Wanted>(text: string): Wanted | string => text;

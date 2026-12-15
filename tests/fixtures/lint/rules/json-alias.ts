const parser = JSON;

export const parsedText = (text: string): unknown => parser.parse(text);

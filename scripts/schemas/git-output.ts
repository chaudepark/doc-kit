export interface StatusEntry {
  readonly code: string;
  readonly path: string;
}

export type LoggedCommit = readonly [sha: string, subject: string];

const PYTHON_LINE_BREAK = /\r\n|[\n\r\v\f\u001c\u001d\u001e\u0085\u2028\u2029]/;

export const splitLines = (text: string): string[] => text.split(PYTHON_LINE_BREAK);

export const firstNonEmptyLine = (text: string): string | null => splitLines(text).map(line => line.trim()).find(Boolean) ?? null;

export const nameLines = (text: string): string[] => text.split(/\r?\n/).filter(Boolean);

function loggedCommit(line: string): LoggedCommit {
  const tab = line.indexOf('\t');
  return [line.slice(0, tab), line.slice(tab + 1)];
}

export const loggedCommits = (log: string): LoggedCommit[] => splitLines(log).filter(line => line.includes('\t')).map(loggedCommit);

export function statusEntries(porcelain: string): StatusEntry[] {
  const fields = porcelain.split('\0');
  const entries: StatusEntry[] = [];
  for (let i = 0; i < fields.length; i += 1) {
    const field = fields[i] ?? '';
    if (field === '') continue;
    const code = field.slice(0, 2);
    entries.push({ code, path: field.slice(3) });
    if (code.includes('R') || code.includes('C')) i += 1;
  }
  return entries;
}

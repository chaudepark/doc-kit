import { splitLines, strip, words } from '../../../scripts/hooks/schemas/text.ts';

export interface RulesIndexRow {
  readonly line: string;
  readonly cells: readonly string[];
}

export interface NodeTestCitation {
  readonly file: string;
  readonly title: string;
}

export type Citation =
  | { readonly kind: 'node'; readonly file: string; readonly title: string }
  | { readonly kind: 'stray'; readonly reference: string }
  | { readonly kind: 'make'; readonly target: string }
  | { readonly kind: 'path'; readonly path: string };

export interface SecurityCitations {
  readonly nodeTests: readonly NodeTestCitation[];
  readonly strayTests: readonly string[];
  readonly paths: readonly string[];
}

const BACKTICKED = /`([^`]+)`/g;
const NODE_CITATION = /^(tests\/node\/[\w.-]+\.test\.[jt]s)::(.+)$/;
const TEST_CITATION = /^(?:[\w./-]+\.\w+::.+|Test\w+|test_\w+)$/;
const SECURITY_TEST_CITATION = /`([\w./-]+\.\w+::[^`]+|Test\w+|test_\w+)`/g;
const SECURITY_PATH = /`((?:apps|crates|packages|scripts|tests)\/[\w./-]+)`/g;
const TABLE_EDGES = /^\|+|\|+$/g;

function indexOf(text: string, marker: string, from = 0): number {
  const position = text.indexOf(marker, from);
  if (position === -1) throw new Error(`${JSON.stringify(marker)} is missing`);
  return position;
}

const isRuleRow = (line: string): boolean => line.startsWith('| ') && !line.startsWith('| Rule') && !line.startsWith('| ---');

const rowOf = (line: string): RulesIndexRow => ({ line, cells: line.replace(TABLE_EDGES, '').split('|').map(strip) });

export function rulesIndexRows(contributing: string): RulesIndexRow[] {
  const rules = contributing.slice(indexOf(contributing, '## Rules'));
  const section = rules.slice(0, indexOf(rules, '\n## ', 4));
  return splitLines(section).filter(isRuleRow).map(rowOf);
}

export const citedNames = (cell: string): string[] => [...cell.matchAll(BACKTICKED)].map(([, name = '']) => name);

function nodeCitation(reference: string): NodeTestCitation | undefined {
  const found = NODE_CITATION.exec(reference);
  if (found === null) return undefined;
  const [, file = '', title = ''] = found;
  return { file, title };
}

export function citationOf(reference: string): Citation {
  const cited = nodeCitation(reference);
  if (cited !== undefined) return { kind: 'node', ...cited };
  if (TEST_CITATION.test(reference)) return { kind: 'stray', reference };
  if (reference.startsWith('make ')) return { kind: 'make', target: reference.slice(5) };
  return { kind: 'path', path: words(reference)[0] ?? '' };
}

export function reportingSection(security: string): string {
  const reporting = security.slice(indexOf(security, '\n## Reporting a vulnerability\n'));
  return reporting.slice(0, indexOf(reporting, '\n## ', 5));
}

export function securityCitations(security: string): SecurityCitations {
  const tests = [...security.matchAll(SECURITY_TEST_CITATION)].map(([, reference = '']) => reference);
  const nodeTests = tests.flatMap(reference => nodeCitation(reference) ?? []);
  const strayTests = tests.filter(reference => nodeCitation(reference) === undefined);
  const paths = [...security.matchAll(SECURITY_PATH)].map(([, path = '']) => path);
  return { nodeTests, strayTests, paths };
}

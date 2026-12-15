type CompiledRecord = Readonly<Record<string, unknown>>;

export interface FindingTerm {
  readonly term: string;
}

export interface Finding {
  readonly code: string;
  readonly line: number;
  readonly terms?: readonly FindingTerm[] | undefined;
  readonly glossaryLine?: number | null | undefined;
  readonly title?: string | undefined;
  readonly term?: string | undefined;
}

const isRecord = (value: unknown): value is CompiledRecord => typeof value === 'object' && value !== null;

const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

const isTerm = (term: unknown): boolean => isRecord(term) && typeof term['term'] === 'string';
const isTermList = (terms: unknown): boolean => terms === undefined || (Array.isArray(terms) && terms.every(isTerm));
const isTextOrAbsent = (text: unknown): boolean => text === undefined || typeof text === 'string';
const isLineOrAbsent = (line: unknown): boolean => line === undefined || line === null || typeof line === 'number';

const hasFindingPlace = (finding: CompiledRecord): boolean => typeof finding['code'] === 'string' && typeof finding['line'] === 'number';
const hasFindingDetails = (finding: CompiledRecord): boolean => isTermList(finding['terms']) && isLineOrAbsent(finding['glossaryLine']) && isTextOrAbsent(finding['title']) && isTextOrAbsent(finding['term']);

const isFinding = (finding: unknown): finding is Finding => isRecord(finding) && hasFindingPlace(finding) && hasFindingDetails(finding);

export const diagnosedFindings = (report: unknown): Finding[] => (isRecord(report) ? listOf(report['findings']).filter(isFinding) : []);

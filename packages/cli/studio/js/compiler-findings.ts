import { _catalogText } from './compiler-catalog.ts';
import type { Place, PlacedMeaning } from './compiler-meanings.ts';

type FindingTerm = { readonly term: string; readonly count: number };
type FindingFields = {
  readonly code: string;
  readonly from?: number;
  readonly to?: number;
  readonly text?: string;
  readonly title?: string;
  readonly terms?: readonly FindingTerm[];
  readonly glossaryLine?: number | null;
  readonly inKeyPlaces?: boolean;
  readonly term?: string;
  readonly first?: string;
  readonly firstLine?: number;
  readonly second?: string;
  readonly width?: number;
};
type Finding = FindingFields & { readonly line: number };
type FindingText = { what: string; fix: string };
type DoctorSection = { index: number; level: number; title: string; width: number; structured: boolean };
type Doctor = {
  meta: Readonly<Record<string, string>>;
  keyLines: Readonly<Record<string, number>>;
  body: string;
  bodyLine: number;
  lines: string[];
  prose: string[];
  places: Place[];
  lead: Place[];
  meanings: PlacedMeaning[];
  proseWidth: number;
  sections: DoctorSection[];
  findings: Finding[];
};

function _found(doctor: Doctor, index: number, { code, ...extra }: FindingFields): void {
  doctor.findings.push({ code, line: doctor.bodyLine + index, ...extra });
}

const _FINDING_CLIP = 48;
const _clipFindingText = (text: string): string => ([...text].length > _FINDING_CLIP ? `${[...text].slice(0, _FINDING_CLIP - 1).join('')}...` : text);
const findingTerms = (lang: string, terms: readonly FindingTerm[]): string => terms.map(({ term, count }) => _catalogText(lang, 'finding.term', { term, count })).join(_catalogText(lang, 'finding.termSeparator'));
const _findingTextParam = (finding: Finding): string | undefined => (finding.code === 'template' ? _clipFindingText(finding.text ?? '') : finding.text);
const _findingParams = (lang: string, finding: Finding): Readonly<Record<string, unknown>> => ({
  ...finding,
  next: (finding.from ?? NaN) + 1,
  terms: finding.terms ? findingTerms(lang, finding.terms) : '',
  longest: finding.title ? _catalogText(lang, 'finding.depth.longest', { title: finding.title }) : '',
  text: _findingTextParam(finding),
});
function findingText(lang: string, finding: Finding): FindingText {
  const params = _findingParams(lang, finding);
  return { what: _catalogText(lang, `finding.${finding.code}.${finding.inKeyPlaces ? 'whatInKeyPlaces' : 'what'}`, params), fix: _catalogText(lang, `finding.${finding.code}.fix`, params) };
}
const findingMessage = (lang: string, finding: Finding): string => _catalogText(lang, 'finding.line', findingText(lang, finding));

export { _found, findingMessage, findingTerms, findingText, type Doctor, type DoctorSection, type Finding };

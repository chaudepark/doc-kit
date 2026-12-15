import { _doctorAcronymFinding, _doctorMeaningFindings } from './compiler-acronyms.ts';
import { _catalogLanguages, newDocumentTemplate } from './compiler-catalog.ts';
import { _rawW } from './compiler-escape.ts';
import { _found, type Doctor, type DoctorSection, type Finding } from './compiler-findings.ts';
import { _meaningsIn, type Place } from './compiler-meanings.ts';
import { _DIRECTIVE_CLOSER_RE, _DIR_OPEN_RE, _FENCE_RE, _HEADING_RE, _OL_RE, _UL_RE, _splitFrontmatter } from './compiler-source.ts';

type ProseScan = { inCode: boolean; uiDepth: number };
type Paragraph = { index: number; text: string };
type DeepScan = { open: boolean[]; deep: number };

const _TEMPLATE_STRUCTURE_RE = /^(?:---|:::|:::(?:tldr|deep|steps|glossary)\b.*|#{2,6}\s.*|badge:.*|toc:.*)?$/;
const _templateExampleLines = (template: string): string[] => _splitFrontmatter(template).body.split('\n').map(line => line.trim()).filter(line => !_TEMPLATE_STRUCTURE_RE.test(line));
const _TEMPLATE_EXAMPLE_LINES: ReadonlySet<string> = new Set(_catalogLanguages().map(newDocumentTemplate).flatMap(_templateExampleLines));
const _TEMPLATE_LEADS: ReadonlySet<string | undefined> = new Set(_catalogLanguages().map(newDocumentTemplate).map(template => _splitFrontmatter(template).meta['lead']));
const _isUiDirective = (name: string): boolean => ['picker', 'cards'].includes(name.toLowerCase());
function _openUiBlock(scan: ProseScan, kind: string): void {
  if (_isUiDirective(kind) || scan.uiDepth > 0) scan.uiDepth++;
}
function _proseLineOutsideUiBlocks(scan: ProseScan, line: string, trimmed: string): string {
  const opener = trimmed.match(_DIR_OPEN_RE);
  if (opener) {
    _openUiBlock(scan, opener[2] ?? '');
    return line;
  }
  if (scan.uiDepth > 0 && _DIRECTIVE_CLOSER_RE.test(trimmed)) {
    scan.uiDepth--;
    return line;
  }
  return scan.uiDepth > 0 && trimmed.startsWith('### ') ? '' : line;
}
function _proseLineOutsideCode(scan: ProseScan, line: string): string {
  const trimmed = line.trim();
  if (_FENCE_RE.test(trimmed)) {
    scan.inCode = !scan.inCode;
    return '';
  }
  if (scan.inCode) return '';
  return _proseLineOutsideUiBlocks(scan, line, trimmed);
}
function _doctorProseLines(lines: readonly string[]): string[] {
  const scan: ProseScan = { inCode: false, uiDepth: 0 };
  return lines.map(line => _proseLineOutsideCode(scan, line));
}
function _titleIndex(prose: readonly string[]): number {
  const title = prose.findIndex(line => /^#\s/.test(line.trim()));
  return title >= 0 ? title : Math.max(0, prose.findIndex(line => line.trim()));
}
function _doctorLeadFinding(doctor: Doctor): void {
  if (doctor.proseWidth > 900 && !doctor.meta['lead'] && !/^:{3,}\s*(?:tldr|summary)\b/m.test(doctor.body)) _found(doctor, _titleIndex(doctor.prose), { code: 'summary' });
}
function _doctorCountSectionLine(section: DoctorSection, trimmed: string): void {
  if (/^(?:[-*|>]|:::|\d+[.)]\s)/.test(trimmed)) section.structured = true;
  section.width += _rawW(trimmed);
}
function _doctorSections(prose: readonly string[]): DoctorSection[] {
  let current: DoctorSection = { index: 0, level: 0, title: '', width: 0, structured: false };
  const sections = [current];
  for (const [index, line] of prose.entries()) {
    const heading = line.trim().match(_HEADING_RE);
    if (!heading) _doctorCountSectionLine(current, line.trim());
    current = heading ? { index, level: (heading[1] ?? '').length, title: (heading[2] ?? '').trim(), width: 0, structured: false } : current;
    if (heading) sections.push(current);
  }
  return sections;
}
function _doctorHeadingFindings(doctor: Doctor): void {
  for (const [position, section] of doctor.sections.entries()) {
    const from = position > 0 ? (doctor.sections[position - 1]?.level ?? 0) : 0;
    if (from && section.level > from + 1) _found(doctor, section.index, { code: 'heading', from, to: section.level, text: section.title });
  }
}
const _isLongUnstructuredSection = (section: DoctorSection): boolean => Boolean(section.title) && section.width > 1800 && !section.structured;
function _doctorSectionFindings(doctor: Doctor): void {
  for (const section of doctor.sections) {
    if (_isLongUnstructuredSection(section)) _found(doctor, section.index, { code: 'section', title: section.title });
  }
}
const _PARAGRAPH_BREAK_RE = /^(?:[#\-*>|<]|:::|```|\d+[.)]\s)/;
type ParagraphScan = { paragraphs: Paragraph[]; current: { index: number; parts: string[] } | null };
function _scanParagraphLine(scan: ParagraphScan, index: number, trimmed: string): void {
  if (trimmed && !_PARAGRAPH_BREAK_RE.test(trimmed)) {
    scan.current = scan.current || { index, parts: [] };
    scan.current.parts.push(trimmed);
    return;
  }
  if (scan.current) scan.paragraphs.push({ index: scan.current.index, text: scan.current.parts.join(' ') });
  scan.current = null;
}
function _doctorParagraphs(prose: readonly string[]): Paragraph[] {
  const scan: ParagraphScan = { paragraphs: [], current: null };
  for (const [index, line] of [...prose, ''].entries()) _scanParagraphLine(scan, index, line.trim());
  return scan.paragraphs;
}
const _isWallOfText = (paragraph: string): boolean => _rawW(paragraph) > 340 || (paragraph.match(/[。！？.!?](?:\s|$)/g) || []).length >= 5;
function _doctorParagraphFindings(doctor: Doctor): void {
  for (const paragraph of _doctorParagraphs(doctor.prose)) {
    if (_isWallOfText(paragraph.text)) _found(doctor, paragraph.index, { code: 'paragraph' });
  }
}
function _doctorAltFindings(doctor: Doctor): void {
  for (const [index, line] of doctor.prose.entries()) {
    for (let i = (line.match(/!\[\s*\]\([^()\n]+\)/g) || []).length; i > 0; i--) _found(doctor, index, { code: 'alt' });
  }
}
function _longestSection(sections: readonly DoctorSection[]): DoctorSection {
  return sections.reduce((longest, section) => (section.width > longest.width ? section : longest));
}
function _doctorDeepFinding(doctor: Doctor): void {
  if (doctor.proseWidth <= 3600 || /^:{3,}\s*deep\b/m.test(doctor.body)) return;
  const longest = _longestSection(doctor.sections);
  const index = longest.title ? longest.index : _titleIndex(doctor.prose);
  _found(doctor, index, { code: 'depth', title: longest.title });
}
function _doctorTemplateFindings(doctor: Doctor): void {
  const lead = doctor.meta['lead'];
  if (_TEMPLATE_LEADS.has(lead)) doctor.findings.push({ code: 'template', line: doctor.keyLines['lead'] ?? NaN, text: `lead: ${lead}` });
  for (const [index, line] of doctor.prose.entries()) {
    if (_TEMPLATE_EXAMPLE_LINES.has(line.trim())) _found(doctor, index, { code: 'template', text: line.trim() });
  }
}
function _trackDeepBlocks(scan: DeepScan, trimmed: string): void {
  const opener = trimmed.match(_DIR_OPEN_RE);
  if (opener) {
    const isDeep = (opener[2] ?? '').toLowerCase() === 'deep';
    scan.open.push(isDeep);
    scan.deep += isDeep ? 1 : 0;
    return;
  }
  if (_DIRECTIVE_CLOSER_RE.test(trimmed) && scan.open.length) scan.deep -= scan.open.pop() ? 1 : 0;
}
function _linesInsideDeep(prose: readonly string[]): boolean[] {
  const scan: DeepScan = { open: [], deep: 0 };
  return prose.map(line => {
    _trackDeepBlocks(scan, line.trim());
    return scan.deep > 0;
  });
}
const _LONG_LIST_ITEM_WIDTH = 600;
function _doctorLongItemFindings(doctor: Doctor): void {
  const inDeep = _linesInsideDeep(doctor.prose);
  for (const [index, line] of doctor.prose.entries()) {
    const item = inDeep[index] ? null : line.match(_UL_RE) || line.match(_OL_RE);
    const width = item ? _rawW((item[2] ?? '').trim()) : 0;
    if (width > _LONG_LIST_ITEM_WIDTH) _found(doctor, index, { code: 'long-item', width });
  }
}
const _DOCTOR_CHECKS: readonly ((doctor: Doctor) => void)[] = [_doctorLeadFinding, _doctorHeadingFindings, _doctorSectionFindings, _doctorParagraphFindings, _doctorAltFindings, _doctorAcronymFinding, _doctorMeaningFindings, _doctorDeepFinding, _doctorTemplateFindings, _doctorLongItemFindings];
function _newDoctor(raw: string): Doctor {
  const { meta, body, bodyLine, keyLines } = _splitFrontmatter(raw);
  const lines = body.split('\n'), prose = _doctorProseLines(lines);
  const places = prose.map((line, index): Place => [line, index]);
  const lead: Place[] = meta['lead'] ? [[meta['lead'], (keyLines['lead'] ?? NaN) - bodyLine]] : [];
  const sections = _doctorSections(prose), proseWidth = _rawW(prose.join('\n').replace(/\s+/g, ''));
  return { meta, keyLines, body, bodyLine, lines, prose, places, lead, meanings: _meaningsIn([...lead, ...places], prose), proseWidth, sections, findings: [] };
}
function diagnoseMd(raw: string): { findings: Finding[] } {
  const doctor = _newDoctor(raw);
  for (const check of _DOCTOR_CHECKS) check(doctor);
  return { findings: doctor.findings.sort((earlier, later) => earlier.line - later.line) };
}

export { diagnoseMd };

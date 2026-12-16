import fs from 'node:fs';
import path from 'node:path';
import type { LoggedCommit } from './schemas/git-output.ts';
import { ReleaseError } from './release-version.ts';

export interface ReleaseHeading {
  readonly version: string;
  readonly date: string;
}

const CONVENTIONAL_SUBJECT = /^([a-z]+)(?:\(([^)]+)\))?(!)?:\s+([^\n]+)$/;
const SECTION_OF_TYPE: ReadonlyMap<string, string> = new Map([
  ['feat', 'Features'],
  ['fix', 'Fixes'],
  ['perf', 'Performance'],
  ['refactor', 'Refactoring'],
  ['docs', 'Documentation'],
  ['ci', 'CI & Build'],
  ['build', 'CI & Build'],
  ['test', 'Tests'],
  ['chore', 'Maintenance'],
  ['style', 'Maintenance'],
  ['revert', 'Reverts'],
]);
const SECTION_ORDER = [
  'Breaking Changes',
  'Features',
  'Fixes',
  'Performance',
  'Refactoring',
  'Documentation',
  'CI & Build',
  'Tests',
  'Reverts',
  'Maintenance',
  'Other',
];

export const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isFile = (file: string): boolean => fs.statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;

function changelogEntry([sha, subject]: LoggedCommit): readonly [section: string, bullet: string] {
  const found = CONVENTIONAL_SUBJECT.exec(subject);
  if (found === null) return ['Other', `- ${subject} (\`${sha}\`)`];
  const [, type = '', scope, bang, description = ''] = found;
  const prefix = scope ? `**${scope}**: ` : '';
  return [bang ? 'Breaking Changes' : (SECTION_OF_TYPE.get(type) ?? 'Other'), `- ${prefix}${description} (\`${sha}\`)`];
}

function groupedEntries(commits: readonly LoggedCommit[]): Map<string, string[]> {
  const grouped = new Map<string, string[]>();
  for (const commit of commits) {
    const [section, bullet] = changelogEntry(commit);
    grouped.set(section, [...(grouped.get(section) ?? []), bullet]);
  }
  return grouped;
}

export function buildChangelogSection(heading: ReleaseHeading, commits: readonly LoggedCommit[], intro: string = ''): string {
  const grouped = groupedEntries(commits);
  if (grouped.size === 0) throw new ReleaseError('no commits since the previous release: nothing to release');
  const lines = [`## [${heading.version}] - ${heading.date}`, ''];
  if (intro.trim()) lines.push(intro.trim(), '');
  for (const section of SECTION_ORDER.filter(name => grouped.has(name))) lines.push(`### ${section}`, ...(grouped.get(section) ?? []), '');
  return `${lines.join('\n').trimEnd()}\n`;
}

export function readReleaseIntro(repo: string, version: string): string {
  const file = path.join(repo, 'docs', 'release-notes', `${version}.md`);
  return isFile(file) ? fs.readFileSync(file, 'utf-8') : '';
}

export function changelogNotes(changelog: string, version: string): string {
  const head = new RegExp(`^## \\[${escapeRegExp(version)}\\][^\\n]*\\n`, 'm').exec(changelog);
  if (head === null) throw new ReleaseError(`CHANGELOG.md has no section for [${version}]`);
  const rest = changelog.slice(head.index + head[0].length);
  const next = /^## /m.exec(rest);
  const body = (next === null ? rest : rest.slice(0, next.index)).trim();
  if (!/^- \S/m.test(body)) throw new ReleaseError(`CHANGELOG.md section [${version}] has no entries; write the release notes first`);
  return `${body}\n`;
}

export function prependChangelog(existing: string, section: string, version: string): string {
  if (new RegExp(`^## \\[${escapeRegExp(version)}\\]`, 'm').test(existing)) throw new ReleaseError(`CHANGELOG.md already contains a section for [${version}]`);
  const first = /^## \[/m.exec(existing);
  if (first !== null) return `${existing.slice(0, first.index)}${section}\n${existing.slice(first.index)}`;
  return `${existing.trimEnd() || '# Changelog'}\n\n${section}`;
}

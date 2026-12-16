import crypto from 'node:crypto';
import fs from 'node:fs';
import { ENHANCE_JS } from '../../packages/cli/cli/page.ts';
import { CORPUS, corpusMarkdown } from './harness.ts';
import { REPO, temporaryDirectory } from './run.ts';
import { type NestingLimits, entityNames, nestingLimits } from './schemas/frozen-inputs.ts';

export interface Digest {
  readonly sha256: string;
  readonly bytes: number;
}

export const KITCHEN_SINK = 'tests/fixtures/kitchen_sink.md';
export const SPEC_DIR = 'tests/spec';

export const read = (rel: string): string => fs.readFileSync(`${REPO}/${rel}`, 'utf-8');
export const NESTING_LIMITS_OF_THE_PYTHON_COMPILER: NestingLimits = nestingLimits(`${REPO}/tests/fixtures/frozen/nesting-limits.json`);
export const html5EntityNames = (): string[] => entityNames(`${REPO}/tests/fixtures/frozen/html5-entity-names.json`);
export const collapseWhitespaceBetweenTagsOnly = (html: string): string => html.trim().replace(/>\s+</g, '><');
export const digest = (text: string): Digest => ({ sha256: crypto.createHash('sha256').update(text, 'utf-8').digest('hex'), bytes: Buffer.byteLength(text, 'utf-8') });
export const countOf = (text: string, part: string): number => text.split(part).length - 1;
export const range = (from: number, until: number): number[] => Array.from({ length: Math.max(0, until - from) }, (_, offset) => from + offset);
export const markdownFilesIn = (dir: string): string[] => fs.readdirSync(`${REPO}/${dir}`).filter(name => name.endsWith('.md')).map(name => `${dir}/${name}`);
export const scratchDir = (): string => temporaryDirectory('dockit-compiler-spec-');
export function readCorpus(rel: string): string {
  if (!fs.existsSync(CORPUS)) corpusMarkdown();
  return fs.readFileSync(`${CORPUS}/${rel}`, 'utf-8');
}
export const withoutAssets = (page: string): string => page.replaceAll(ENHANCE_JS, '<ENHANCE JS>');
const isMarkdownDirectlyIn = (dir: string) => (rel: string): boolean => rel.startsWith(`${dir}/`) && !rel.slice(dir.length + 1).includes('/') && rel.endsWith('.md');
export const corpusMarkdownIn = (dir: string): string[] => corpusMarkdown().filter(isMarkdownDirectlyIn(dir));

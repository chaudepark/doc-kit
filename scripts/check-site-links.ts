#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseHtml } from '../packages/cli/cli/html-parser.ts';
import { commandArguments } from './schemas/command-line.ts';

const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const LINK_ATTRIBUTES = new Set(['href', 'src']);

function decodedRun(run: string): string {
  try {
    return decodeURIComponent(run);
  } catch {
    return run;
  }
}

const unquote = (text: string): string => text.replace(/(?:%[0-9A-Fa-f]{2})+/g, decodedRun);

export function linksIn(pageHtml: string): string[] {
  const urls: string[] = [];
  const onopentag = (_tag: string, attributes: ReadonlyMap<string, string>): void => {
    for (const [name, value] of attributes) if (LINK_ATTRIBUTES.has(name) && value) urls.push(value);
  };
  parseHtml(pageHtml, { onopentag });
  return urls;
}

export function relativeLinkProblem(root: string, page: string, url: string): string | null {
  if (url.startsWith('#') || url.startsWith('//') || SCHEME.test(url)) return null;
  const target = unquote(url.split(/[?#]/)[0] ?? '');
  if (!target) return null;
  const where = path.relative(root, page);
  if (target.startsWith('/')) return `${where}: ${url} -> root-relative; the Pages site lives under /doc-kit/`;
  if (!fs.existsSync(path.join(path.dirname(page), target))) return `${where}: ${url} -> no such file`;
  return null;
}

function byParts(left: string, right: string): number {
  const [leftParts, rightParts] = [left.split(path.sep), right.split(path.sep)];
  for (let i = 0; i < Math.min(leftParts.length, rightParts.length); i += 1) {
    const [leftPart = '', rightPart = ''] = [leftParts[i], rightParts[i]];
    if (leftPart !== rightPart) return leftPart < rightPart ? -1 : 1;
  }
  return leftParts.length - rightParts.length;
}

function pageProblems(root: string, rel: string): string[] {
  const page = path.join(root, rel);
  return linksIn(fs.readFileSync(page, 'utf-8')).flatMap(url => relativeLinkProblem(root, page, url) ?? []);
}

export function brokenLinks(root: string): string[] {
  const pages = fs.readdirSync(root, { recursive: true, encoding: 'utf-8' }).filter(rel => rel.endsWith('.html')).sort(byParts);
  return pages.flatMap(rel => pageProblems(root, rel));
}

export function main(argv: readonly string[]): number {
  const [root] = argv;
  if (argv.length !== 1 || root === undefined) {
    console.error('usage: check-site-links.ts <site-dir>');
    return 2;
  }
  const problems = brokenLinks(root);
  for (const problem of problems) console.error(`error: ${problem}`);
  if (problems.length > 0) return 1;
  console.log(`ok (relative links under ${root} all resolve)`);
  return 0;
}

if (import.meta.main) process.exitCode = main(commandArguments());

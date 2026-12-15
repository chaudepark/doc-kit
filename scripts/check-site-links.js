#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PythonHtmlParser } from '../packages/cli/cli/check.js';

const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;

const unquote = text => text.replace(/(?:%[0-9A-Fa-f]{2})+/g, run => {
  try {
    return decodeURIComponent(run);
  } catch {
    return run;
  }
});

export function linksIn(pageHtml) {
  const urls = [];
  const handler = {
    handleStartTag: (_tag, attrs) => {
      for (const [name, value] of attrs) if ((name === 'href' || name === 'src') && value) urls.push(value);
    },
    handleEndTag: () => {},
    handleData: () => {},
  };
  new PythonHtmlParser(handler).feedAndClose(pageHtml);
  return urls;
}

export function relativeLinkProblem(root, page, url) {
  if (url.startsWith('#') || url.startsWith('//') || SCHEME.test(url)) return null;
  const target = unquote(url.split(/[?#]/)[0]);
  if (!target) return null;
  const where = path.relative(root, page);
  if (target.startsWith('/')) return `${where}: ${url} -> root-relative; the Pages site lives under /doc-kit/`;
  if (!fs.existsSync(path.join(path.dirname(page), target))) return `${where}: ${url} -> no such file`;
  return null;
}

const byParts = (a, b) => {
  const x = a.split(path.sep), y = b.split(path.sep);
  for (let i = 0; i < Math.min(x.length, y.length); i += 1) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return x.length - y.length;
};

export function brokenLinks(root) {
  const pages = fs.readdirSync(root, { recursive: true }).filter(rel => rel.endsWith('.html')).sort(byParts);
  return pages.flatMap(rel => {
    const page = path.join(root, rel);
    return linksIn(fs.readFileSync(page, 'utf-8')).map(url => relativeLinkProblem(root, page, url)).filter(Boolean);
  });
}

export function main(argv) {
  if (argv.length !== 1) {
    console.error('usage: check-site-links.js <site-dir>');
    return 2;
  }
  const problems = brokenLinks(argv[0]);
  for (const problem of problems) console.error(`error: ${problem}`);
  if (problems.length) return 1;
  console.log(`ok (relative links under ${argv[0]} all resolve)`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));

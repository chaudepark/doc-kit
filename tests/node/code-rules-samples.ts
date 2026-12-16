import fs from 'node:fs';
import { REPO } from './run.ts';

export type RulesBySample = Readonly<Record<string, readonly string[]>>;

export const FIXTURES = 'tests/fixtures/lint';
export const OXLINT = `${REPO}/node_modules/.bin/oxlint`;
export const ESLINT = `${REPO}/node_modules/.bin/eslint`;
export const TSC = `${REPO}/node_modules/.bin/tsc`;

export function fixturesUnder(dir: string): string[] {
  return fs.readdirSync(`${REPO}/${FIXTURES}/${dir}`, { recursive: true }).map(String).filter(name => /\.[jt]s$/.test(name)).map(name => `${dir}/${name}`);
}

export const sortedRules = (expected: RulesBySample): Record<string, string[]> => Object.fromEntries(Object.entries(expected).map(([rel, rules]) => [rel, [...rules].sort()]));

export const repoText = (rel: string): string => fs.readFileSync(`${REPO}/${rel}`, 'utf-8');

#!/usr/bin/env node
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { joinedScriptSource } from './minify-js.ts';
import { REPO } from './repository.ts';
import { commandArguments } from './schemas/command-line.ts';

export const WEB_DIR = `${REPO}/apps/web`;
export const SITE_SCRIPTS = ['site', 'tides-sea'] as const;

export function siteScript(entry: string, webDir: string = WEB_DIR): string {
  return joinedScriptSource(entry, name => stripTypeScriptTypes(fs.readFileSync(`${webDir}/${name}.ts`, 'utf-8'))) + '\n';
}

export function main(argv: readonly string[]): number {
  const [siteDir] = argv;
  if (argv.length !== 1 || siteDir === undefined) {
    console.error('usage: build-site.ts <site-dir>');
    return 2;
  }
  for (const entry of SITE_SCRIPTS) fs.writeFileSync(`${siteDir}/${entry}.js`, siteScript(entry));
  console.log(`built ${SITE_SCRIPTS.map(entry => `${entry}.js`).join(' and ')} into ${siteDir}/ from apps/web/*.ts`);
  return 0;
}

if (import.meta.main) process.exitCode = main(commandArguments());

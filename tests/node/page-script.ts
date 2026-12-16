import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { PAGE_SCRIPT_DIR, pageScriptSource } from '../../scripts/minify-js.ts';

export const pageScriptFiles = (): string[] => fs.globSync('**/*.{js,ts}', { cwd: PAGE_SCRIPT_DIR }).sort().map(rel => `${PAGE_SCRIPT_DIR}/${rel}`);

export const pageScriptSources = (): string => pageScriptFiles().map(file => fs.readFileSync(file, 'utf-8')).join('\n');

export const pageScriptJs = (): string => pageScriptSource(name => stripTypeScriptTypes(fs.readFileSync(`${PAGE_SCRIPT_DIR}/${name}.ts`, 'utf-8')));

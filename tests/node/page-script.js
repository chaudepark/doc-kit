import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { PAGE_SCRIPT_DIR, pageScriptSource } from '../../scripts/minify-js.js';

export const pageScriptFiles = () => fs.globSync('**/*.{js,ts}', { cwd: PAGE_SCRIPT_DIR }).sort().map(rel => `${PAGE_SCRIPT_DIR}/${rel}`);

export const pageScriptSources = () => pageScriptFiles().map(file => fs.readFileSync(file, 'utf-8')).join('\n');

export const pageScriptJs = () => pageScriptSource(name => stripTypeScriptTypes(fs.readFileSync(`${PAGE_SCRIPT_DIR}/${name}.ts`, 'utf-8')));
